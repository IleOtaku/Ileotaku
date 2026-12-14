"use strict";

/**
 * One-off removal of creator earnings that were paid from refunded money. Every coin purchase
 * before the relaunch was refunded through Paystack and the coins were zeroed
 * (scripts/reset-coin-balances.cjs), but the creator earnings those coins paid for are still in the
 * ledger. This takes them back out.
 *
 * DRY RUN BY DEFAULT: it prints what would change and changes nothing.
 *
 * What is cleared:
 *  - Coin-funded earnings (chapter and episode unlocks, tips, gifts, sticker and flair-pack sales)
 *    posted before the cut-off, which is when the latest coin reset finished
 *    (coinBalanceResets/{run}.finishedAt), or --before <ISO time>.
 *  - With --include-platinum, Platinum earnings (credits and pool shares) before the cut-off too,
 *    for when the Platinum payments were refunded as well.
 *
 * How (the ledger stays append-only and Σ entries == available + reserved + pending):
 *  - Each creator is changed in transactions that re-read the entries and the balance.
 *  - One `clawback` entry per work takes the money back out; the cleared earnings are marked
 *    (clearedAt, clearedBy) and stop being pending, so they never mature or count twice.
 *  - The balance's old values and the cleared entry ids are copied to
 *    refundedEarningsClears/{runId}/creators/{uid} first, so it can be checked and undone by hand.
 *  - A creator whose balance would go below zero (money already reserved or paid out) is skipped
 *    and listed for a finance admin. Idempotent: a second run finds nothing to do.
 *
 *   node scripts/clear-refunded-earnings.cjs --project-id ileotaku-17a2d --confirm-project ileotaku-17a2d [--apply] [--include-platinum] [--before 2026-12-14T15:00:00Z]
 */

const COIN_TYPES = ["chapter_unlock", "episode_unlock", "tip", "gift", "sticker_sale", "flair_pack_sale"];
const PLATINUM_TYPES = ["platinum_credit", "platinum_pool"];
const CHUNK = 150;

const kobo = (v) => (typeof v === "number" && Number.isSafeInteger(v) ? v : 0);
const naira = (k) => Math.round(k) / 100;

function parseArgs(argv) {
  const args = { apply: false, includePlatinum: false, before: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--project-id") args.projectId = argv[++i];
    else if (a === "--confirm-project") args.confirmProject = argv[++i];
    else if (a === "--apply") args.apply = true;
    else if (a === "--include-platinum") args.includePlatinum = true;
    else if (a === "--before") {
      const v = argv[++i];
      if (!v || !Number.isFinite(Date.parse(v))) throw new Error("--before needs an ISO date and time.");
      args.before = new Date(v).toISOString();
    } else throw new Error("Unknown argument: " + a);
  }
  if (!args.projectId || args.projectId !== args.confirmProject) {
    throw new Error("Refusing to run: --project-id and --confirm-project must both be supplied and match exactly.");
  }
  return args;
}

/** Pure: which of one creator's entries are cleared, and how the balance changes. */
function planCreator(balance = {}, entries = [], { cutoff, types }) {
  const clear = entries
    .filter((e) => e && types.includes(e.type) && !e.clearedAt && typeof e.createdAt === "string" && e.createdAt < cutoff && kobo(e.amountKobo) > 0)
    .map((e) => ({
      id: e.id, type: e.type, amountKobo: kobo(e.amountKobo), pending: e.pending === true,
      workId: typeof e.refs?.workId === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(e.refs.workId) ? e.refs.workId : null,
      createdAt: e.createdAt,
    }))
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
  if (clear.length === 0) return null;
  const pendingKobo = clear.filter((e) => e.pending).reduce((s, e) => s + e.amountKobo, 0);
  const maturedKobo = clear.filter((e) => !e.pending).reduce((s, e) => s + e.amountKobo, 0);
  const byType = {};
  for (const e of clear) byType[e.type] = (byType[e.type] ?? 0) + e.amountKobo;
  const before = {
    availableKobo: kobo(balance.availableKobo), reservedKobo: kobo(balance.reservedKobo), pendingKobo: kobo(balance.pendingKobo),
    lifetimeEarnedKobo: kobo(balance.lifetimeEarnedKobo), lifetimePaidOutKobo: kobo(balance.lifetimePaidOutKobo),
  };
  const after = {
    ...before,
    availableKobo: before.availableKobo - maturedKobo,
    pendingKobo: before.pendingKobo - pendingKobo,
    lifetimeEarnedKobo: before.lifetimeEarnedKobo - pendingKobo - maturedKobo,
  };
  const blocked = after.availableKobo < 0 || after.pendingKobo < 0
    ? "Balance would go below zero: some of this money is reserved for a payout or was already paid out."
    : null;
  return { clear, totalKobo: pendingKobo + maturedKobo, pendingKobo, maturedKobo, byType, before, after, blocked };
}

/** Pure: the writes for one chunk of a creator's cleared entries (one clawback per work). */
function chunkWrites(uid, chunk, { runId, at }) {
  const groups = new Map();
  for (const e of chunk) {
    const key = e.workId ?? "";
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const clawbacks = [];
  const marks = [];
  for (const [workId, list] of groups) {
    const total = list.reduce((s, e) => s + e.amountKobo, 0);
    const entryId = `clearref_${list[0].id}`.slice(0, 200);
    clawbacks.push({
      entryId,
      doc: {
        uid, type: "clawback", amountKobo: -total, period: at.slice(0, 7),
        description: `Earnings removed: paid from coins that were refunded (${list.length} earning${list.length === 1 ? "" : "s"})`,
        refs: { ...(workId ? { workId } : {}), reason: "refunded_purchases", entries: list.length, runId },
        createdAt: at,
      },
    });
    for (const e of list) marks.push({ id: e.id, patch: { pending: false, clearedAt: at, clearedBy: entryId, clearedRun: runId } });
  }
  const pending = chunk.filter((e) => e.pending).reduce((s, e) => s + e.amountKobo, 0);
  const matured = chunk.filter((e) => !e.pending).reduce((s, e) => s + e.amountKobo, 0);
  const work = {};
  for (const e of chunk) if (e.workId) work[e.workId] = (work[e.workId] ?? 0) - e.amountKobo;
  return { clawbacks, marks, deltas: { availableKobo: -matured, pendingKobo: -pending, lifetimeEarnedKobo: -(pending + matured), work } };
}

async function findCutoff(db, override) {
  if (override) return { cutoff: override, source: "--before" };
  const runs = await db.collection("coinBalanceResets").get();
  const finished = runs.docs.map((d) => d.data().finishedAt).filter((s) => typeof s === "string").sort();
  if (finished.length === 0) throw new Error("No finished coin reset found. Pass --before <ISO time>.");
  return { cutoff: finished[finished.length - 1], source: "latest coin reset" };
}

async function run(db, FieldValue, args, log = console.log) {
  const { cutoff, source } = await findCutoff(db, args.before);
  const types = args.includePlatinum ? [...COIN_TYPES, ...PLATINUM_TYPES] : COIN_TYPES;
  const [balances, entries] = await Promise.all([
    db.collection("creatorBalances").get(),
    db.collectionGroup("ledgerEntries").get(),
  ]);
  const balanceBy = new Map(balances.docs.map((d) => [d.id, d.data()]));
  const entriesBy = new Map();
  for (const d of entries.docs) {
    const uid = d.ref?.parent?.parent?.id ?? d.data().uid;
    if (typeof uid !== "string") continue;
    entriesBy.set(uid, [...(entriesBy.get(uid) ?? []), { ...d.data(), id: d.id }]);
  }
  const plans = [...entriesBy.keys()].sort()
    .map((uid) => ({ uid, plan: planCreator(balanceBy.get(uid), entriesBy.get(uid), { cutoff, types }) }))
    .filter((x) => x.plan);
  const ok = plans.filter((x) => !x.plan.blocked);
  const blocked = plans.filter((x) => x.plan.blocked);
  // What the other setting would add, so the dry run shows both.
  const platinumOnly = args.includePlatinum ? null : [...entriesBy.keys()]
    .map((uid) => planCreator(balanceBy.get(uid), entriesBy.get(uid), { cutoff, types: PLATINUM_TYPES }))
    .filter(Boolean);
  const byType = {};
  for (const { plan } of plans) for (const [t, k] of Object.entries(plan.byType)) byType[t] = naira((byType[t] ?? 0) * 100 + k);

  log(JSON.stringify({
    mode: args.apply ? "APPLY" : "DRY RUN",
    cutoff, cutoffFrom: source,
    clearing: args.includePlatinum ? "coin-funded and Platinum earnings" : "coin-funded earnings",
    creatorsScanned: entriesBy.size,
    creatorsWithEarningsToClear: plans.length,
    earningsToClear: plans.reduce((s, x) => s + x.plan.clear.length, 0),
    totalNGN: naira(plans.reduce((s, x) => s + x.plan.totalKobo, 0)),
    stillOnHoldNGN: naira(plans.reduce((s, x) => s + x.plan.pendingKobo, 0)),
    alreadyPayableNGN: naira(plans.reduce((s, x) => s + x.plan.maturedKobo, 0)),
    byTypeNGN: byType,
    creatorsSkippedNeedReview: blocked.length,
    ...(platinumOnly ? { platinumEarningsNotIncludedNGN: naira(platinumOnly.reduce((s, p) => s + p.totalKobo, 0)), platinumCreatorsNotIncluded: platinumOnly.length } : {}),
  }, null, 2));
  for (const { uid, plan } of plans.slice(0, 200)) {
    log(`  ${uid}: ₦${naira(plan.totalKobo)} in ${plan.clear.length} earning(s) (on hold ₦${naira(plan.pendingKobo)}, payable ₦${naira(plan.maturedKobo)}); balance after: payable ₦${naira(plan.after.availableKobo)}, on hold ₦${naira(plan.after.pendingKobo)}${plan.blocked ? ` — SKIPPED: ${plan.blocked}` : ""}`);
  }
  if (plans.length > 200) log(`  …and ${plans.length - 200} more`);
  if (!args.apply) {
    log("\nDry run only. Nothing was changed.");
    return { cleared: 0, clearedKobo: 0, plans };
  }
  if (ok.length === 0) {
    log("\nNothing to clear.");
    return { cleared: 0, clearedKobo: 0, plans };
  }

  const at0 = new Date().toISOString();
  const runId = at0.replace(/[:.]/g, "-");
  const runRef = db.collection("refundedEarningsClears").doc(runId);
  await runRef.set({ startedAt: at0, cutoff, includePlatinum: args.includePlatinum, planned: ok.length });
  let cleared = 0;
  let clearedKobo = 0;
  for (const { uid, plan } of ok) {
    const balanceRef = db.collection("creatorBalances").doc(uid);
    const ledger = balanceRef.collection("ledgerEntries");
    const ids = plan.clear.map((e) => e.id);
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunkIds = ids.slice(i, i + CHUNK);
      const done = await db.runTransaction(async (tx) => {
        const [balanceSnap, ...snaps] = await Promise.all([tx.get(balanceRef), ...chunkIds.map((id) => tx.get(ledger.doc(id)))]);
        const fresh = snaps.filter((s) => s.exists).map((s) => ({ ...s.data(), id: s.id }));
        const p = planCreator(balanceSnap.exists ? balanceSnap.data() : {}, fresh, { cutoff, types });
        if (!p || p.blocked) return 0;
        const at = new Date().toISOString();
        const w = chunkWrites(uid, p.clear, { runId, at });
        tx.set(runRef.collection("creators").doc(`${uid}_${i / CHUNK}`), {
          uid, before: p.before, after: p.after, entries: p.clear.map((e) => ({ id: e.id, type: e.type, amountKobo: e.amountKobo, pending: e.pending, workId: e.workId })),
          clawbacks: w.clawbacks.map((c) => c.entryId), clearedAt: at,
        });
        for (const m of w.marks) tx.update(ledger.doc(m.id), m.patch);
        for (const c of w.clawbacks) tx.create(ledger.doc(c.entryId), c.doc);
        tx.set(balanceRef, {
          availableKobo: FieldValue.increment(w.deltas.availableKobo),
          pendingKobo: FieldValue.increment(w.deltas.pendingKobo),
          lifetimeEarnedKobo: FieldValue.increment(w.deltas.lifetimeEarnedKobo),
          ...(Object.keys(w.deltas.work).length ? { workEarnedKobo: Object.fromEntries(Object.entries(w.deltas.work).map(([k, v]) => [k, FieldValue.increment(v)])) } : {}),
          updatedAt: at, lastEntryAt: at,
        }, { merge: true });
        return p.totalKobo;
      });
      if (done > 0) { cleared++; clearedKobo += done; }
    }
  }
  await runRef.set({ finishedAt: new Date().toISOString(), chunksCleared: cleared, clearedNGN: naira(clearedKobo) }, { merge: true });
  log(`\nCleared ₦${naira(clearedKobo)} from ${ok.length} creator(s). Backup: refundedEarningsClears/${runId}/creators.`);
  return { cleared, clearedKobo, runId, plans };
}

async function main() {
  const args = parseArgs(process.argv);
  const { initializeApp, applicationDefault, getApps } = require("firebase-admin/app");
  const { getFirestore, FieldValue } = require("firebase-admin/firestore");
  const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: args.projectId });
  if (app.options.projectId !== args.projectId) throw new Error("Firebase Admin resolved a different project. Refusing to continue.");
  await run(getFirestore(app), FieldValue, args);
}

if (require.main === module) main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
module.exports = { planCreator, chunkWrites, parseArgs, run, COIN_TYPES, PLATINUM_TYPES };

"use strict";

/**
 * One-off, idempotent backfill of the creator ledger from the pre-ledger coin history.
 *
 * DRY RUN BY DEFAULT: prints what it would post and why each historical row was included or
 * excluded. Nothing is written unless --apply is given. Every posted entry has a deterministic id
 * (backfill_unlock_{tx}, backfill_legacy_payout_{run}_{uid}), so re-running never double-posts.
 *
 * What it credits — and only this:
 *   • Version-2 server-verified chapter unlocks with a verified NGN cost basis
 *     (cashEligibleValueNGN > 0) that pre-date the ledger (no creatorLedgerEntryId), at the
 *     CURRENT published 70% creator share. Self-unlocks, imported/classic titles, unknown series
 *     and accounts that can't earn are excluded.
 * What it never credits:
 *   • Legacy/unpriced coin spends — there is no proof of the cash behind them (see
 *     docs/finance-reconciliation.md: never apply the ₦6 fallback as audited value).
 *   • Version-2 tips — the creator already received the coins (with their cost basis) as
 *     spendable Purchased Coins; crediting cash too would pay twice.
 *   • Historical Platinum — old reads were browser-written and can't be trusted.
 * Optional (--include-legacy-payouts): records transfers marked PAID by the old `payouts`
 * runs as `payout_direct` debits, so they aren't paid again. Review the dry run first.
 *
 *   node scripts/migrate-creator-ledger.cjs --project-id ileotaku-17a2d --confirm-project ileotaku-17a2d
 *   node scripts/migrate-creator-ledger.cjs --project-id … --confirm-project … --apply [--include-legacy-payouts]
 */
const { planLedgerBackfill } = require("./creator-ledger-backfill-plan.cjs");

function parseArgs(argv) {
  const args = { apply: false, includeLegacyPayouts: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--project-id") args.projectId = argv[++i];
    else if (argv[i] === "--confirm-project") args.confirmProject = argv[++i];
    else if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--include-legacy-payouts") args.includeLegacyPayouts = true;
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log("Usage: node scripts/migrate-creator-ledger.cjs --project-id <p> --confirm-project <p> [--apply] [--include-legacy-payouts]");
    return;
  }
  if (!args.projectId || args.projectId !== args.confirmProject) {
    throw new Error("Refusing to run: --project-id and --confirm-project must both be supplied and match exactly.");
  }
  const { initializeApp, applicationDefault, getApps } = require("firebase-admin/app");
  const { getFirestore, FieldValue } = require("firebase-admin/firestore");
  const app = getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: args.projectId });
  if (app.options.projectId !== args.projectId) throw new Error("Firebase Admin resolved a different project. Refusing to continue.");
  const db = getFirestore(app);

  const [txSnap, seriesSnap, usersSnap, legacySnap] = await Promise.all([
    // Full scan (like export-paystack-ledger.cjs): no collection-group index exists on category.
    db.collectionGroup("transactions").get(),
    db.collection("publishedSeries").get(),
    db.collection("users").get(),
    db.collection("payouts").get(),
  ]);
  const plan = planLedgerBackfill({
    transactions: txSnap.docs.map((d) => ({ id: d.id, path: d.ref.path, ...d.data() })),
    series: Object.fromEntries(seriesSnap.docs.map((d) => [d.id, d.data()])),
    users: Object.fromEntries(usersSnap.docs.map((d) => [d.id, d.data()])),
    legacyRuns: legacySnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    includeLegacyPayouts: args.includeLegacyPayouts,
  });

  console.log(JSON.stringify({ mode: args.apply ? "APPLY" : "DRY RUN", project: args.projectId, summary: plan.summary, excluded: plan.excludedByReason }, null, 2));
  if (!args.apply) {
    console.log("Dry run only. Re-run with --apply to post " + plan.entries.length + " entries.");
    return;
  }

  let posted = 0, skipped = 0;
  for (const entry of plan.entries) {
    const balanceRef = db.collection("creatorBalances").doc(entry.uid);
    const batch = db.batch();
    batch.create(balanceRef.collection("ledgerEntries").doc(entry.entryId), {
      uid: entry.uid, type: entry.type, amountKobo: entry.amountKobo, period: entry.period,
      description: entry.description, refs: entry.refs, actorUid: "migration", createdAt: entry.createdAt,
    });
    const earned = entry.type === "payout_direct" ? 0 : entry.amountKobo;
    const paidOut = entry.type === "payout_direct" ? -entry.amountKobo : 0;
    batch.set(balanceRef, {
      uid: entry.uid,
      availableKobo: FieldValue.increment(entry.amountKobo),
      reservedKobo: FieldValue.increment(0),
      lifetimeEarnedKobo: FieldValue.increment(earned),
      lifetimePaidOutKobo: FieldValue.increment(paidOut),
      updatedAt: new Date().toISOString(),
    }, { merge: true });
    try {
      await batch.commit();
      posted++;
    } catch (error) {
      if (error && (error.code === 6 || String(error.message).includes("ALREADY_EXISTS"))) skipped++;
      else throw error;
    }
  }
  console.log(`Posted ${posted} entries; ${skipped} already existed.`);
}

main().catch((error) => { console.error(error.message || error); process.exitCode = 1; });

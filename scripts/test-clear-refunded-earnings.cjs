"use strict";
/** scripts/clear-refunded-earnings.cjs: what is cleared, what is protected, and that the ledger stays balanced. */
const assert = require("node:assert/strict");
const { createFakeFirestore } = require("./fake-firestore.cjs");
const { planCreator, chunkWrites, parseArgs, run, COIN_TYPES } = require("./clear-refunded-earnings.cjs");

const CUTOFF = "2026-12-14T14:40:30.000Z";
const coinTypes = { cutoff: CUTOFF, types: COIN_TYPES };

// Pure planning.
assert.equal(planCreator({}, [], coinTypes), null, "no entries, nothing to do");
const entries = [
  { id: "chapter_a", type: "chapter_unlock", amountKobo: 1000, pending: true, createdAt: "2026-11-20T10:00:00Z", refs: { workId: "w1" } },
  { id: "tip_b", type: "tip", amountKobo: 500, pending: false, createdAt: "2026-11-01T10:00:00Z", refs: { workId: "w2" } },
  { id: "credit_c", type: "platinum_credit", amountKobo: 300, pending: true, createdAt: "2026-11-21T10:00:00Z", refs: { workId: "w1" } },
  { id: "chapter_late", type: "chapter_unlock", amountKobo: 700, pending: true, createdAt: "2026-12-14T21:30:00Z", refs: { workId: "w1" } },
  { id: "chapter_done", type: "chapter_unlock", amountKobo: 900, pending: false, clearedAt: "2026-12-01T00:00:00Z", createdAt: "2026-11-02T00:00:00Z" },
  { id: "clearref_chapter_done", type: "clawback", amountKobo: -900, createdAt: "2026-12-01T00:00:00Z" },
  { id: "adj", type: "adjustment", amountKobo: 200, createdAt: "2026-11-03T00:00:00Z" },
];
const balance = { availableKobo: 500 + 200, reservedKobo: 0, pendingKobo: 1000 + 300 + 700, lifetimeEarnedKobo: 2700 };
const p = planCreator(balance, entries, coinTypes);
assert.deepEqual(p.clear.map((e) => e.id), ["tip_b", "chapter_a"], "coin earnings before the cut-off only; Platinum, later, already cleared and adjustments stay");
assert.equal(p.totalKobo, 1500);
assert.equal(p.pendingKobo, 1000);
assert.equal(p.maturedKobo, 500);
assert.deepEqual(p.after, { availableKobo: 200, reservedKobo: 0, pendingKobo: 1000, lifetimeEarnedKobo: 1200, lifetimePaidOutKobo: 0 });
assert.equal(p.blocked, null);
const withPlatinum = planCreator(balance, entries, { cutoff: CUTOFF, types: [...COIN_TYPES, "platinum_credit", "platinum_pool"] });
assert.equal(withPlatinum.totalKobo, 1800, "--include-platinum adds Platinum earnings");
const reserved = planCreator({ availableKobo: 0, reservedKobo: 500, pendingKobo: 1000 }, entries, coinTypes);
assert.match(reserved.blocked, /below zero/, "money reserved for a payout or paid out is never pulled below zero");

const w = chunkWrites("u1", p.clear, { runId: "r", at: "2026-12-15T00:00:00.000Z" });
assert.deepEqual(w.clawbacks.map((c) => [c.entryId, c.doc.amountKobo, c.doc.refs.workId]), [["clearref_tip_b", -500, "w2"], ["clearref_chapter_a", -1000, "w1"]], "one clawback per work");
assert.deepEqual(w.deltas, { availableKobo: -500, pendingKobo: -1000, lifetimeEarnedKobo: -1500, work: { w2: -500, w1: -1000 } });

assert.throws(() => parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "b"]), /must both be supplied and match/);
assert.throws(() => parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "a", "--yes"]), /Unknown argument/);
assert.throws(() => parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "a", "--before", "soon"]), /ISO/);
assert.deepEqual(parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "a"]), { apply: false, includePlatinum: false, before: null, projectId: "a", confirmProject: "a" }, "dry run by default");

// End to end against the fake Firestore.
(async () => {
  const { db, FieldValue, get, put, paths } = createFakeFirestore();
  put("coinBalanceResets/old", { finishedAt: "2026-12-01T00:00:00.000Z" });
  put("coinBalanceResets/latest", { finishedAt: CUTOFF });
  put("creatorBalances/u1", { ...balance, workEarnedKobo: { w1: 2000, w2: 500 } });
  for (const e of entries) { const { id, ...data } = e; put(`creatorBalances/u1/ledgerEntries/${id}`, { uid: "u1", ...data }); }
  put("creatorBalances/u2", { availableKobo: 0, reservedKobo: 400, pendingKobo: 0, lifetimeEarnedKobo: 400 });
  put("creatorBalances/u2/ledgerEntries/chapter_x", { uid: "u2", type: "chapter_unlock", amountKobo: 400, pending: false, createdAt: "2026-11-05T00:00:00Z" });
  const quiet = () => {};

  const dry = await run(db, FieldValue, { apply: false, includePlatinum: false, before: null }, quiet);
  assert.equal(dry.plans.length, 2);
  assert.equal(get("creatorBalances/u1").pendingKobo, 2000, "dry run changes nothing");
  assert.equal(paths("refundedEarningsClears").length, 0);

  const sum = (uid) => paths(`creatorBalances/${uid}/ledgerEntries/`).reduce((s, x) => s + get(x).amountKobo, 0);
  const res = await run(db, FieldValue, { apply: true, includePlatinum: false, before: null }, quiet);
  assert.equal(res.clearedKobo, 1500, "the latest reset is the cut-off; the reserved creator is skipped");
  const b = get("creatorBalances/u1");
  assert.deepEqual([b.availableKobo, b.pendingKobo, b.lifetimeEarnedKobo], [200, 1000, 1200]);
  assert.deepEqual(b.workEarnedKobo, { w1: 1000, w2: 0 }, "work cards drop the cleared money");
  assert.equal(sum("u1"), b.availableKobo + b.reservedKobo + b.pendingKobo, "Σ entries == available + reserved + pending");
  const a = get("creatorBalances/u1/ledgerEntries/chapter_a");
  assert.equal(a.pending, false, "a cleared earning never matures");
  assert.equal(a.clearedBy, "clearref_chapter_a");
  assert.equal(a.amountKobo, 1000, "the original entry keeps its amount; the clawback takes it back out");
  assert.equal(get("creatorBalances/u1/ledgerEntries/chapter_late").clearedAt, undefined, "earnings after the reset stay");
  assert.equal(get("creatorBalances/u2").reservedKobo, 400, "skipped creator untouched");
  const backups = paths("refundedEarningsClears/");
  assert.ok(backups.some((x) => x.endsWith("/creators/u1_0")), "backup written before the change");
  assert.equal(get(backups.find((x) => x.endsWith("/creators/u1_0"))).before.pendingKobo, 2000);

  const again = await run(db, FieldValue, { apply: true, includePlatinum: false, before: null }, quiet);
  assert.equal(again.clearedKobo, 0, "idempotent");
  assert.equal(get("creatorBalances/u1").pendingKobo, 1000);

  const plat = await run(db, FieldValue, { apply: true, includePlatinum: true, before: null }, quiet);
  assert.equal(plat.clearedKobo, 300, "Platinum earnings only with --include-platinum");
  assert.equal(sum("u1"), get("creatorBalances/u1").availableKobo + get("creatorBalances/u1").pendingKobo);

  console.log("Clear refunded earnings: coin earnings before the latest coin reset cleared with one clawback per work, held and payable money both handled, ledger stays balanced, reserved money protected, Platinum opt-in, backup first, idempotent, dry run by default.");
})().catch((e) => { console.error(e); process.exitCode = 1; });

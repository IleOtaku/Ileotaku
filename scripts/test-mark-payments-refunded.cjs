"use strict";
/** scripts/mark-payments-refunded.cjs: which payments the pre-relaunch refund sweep marks. */
const assert = require("node:assert/strict");
const { planSweep, summarize, parseArgs } = require("./mark-payments-refunded.cjs");

const tx = (ref, amountNGN, createdAt, extra = {}) => ({ type: "purchase", serverVerified: true, paystackRef: ref, amountNGN, createdAt, category: "coins", userId: "u1", ...extra });
const plan = planSweep([
  tx("ref_dec_000", 300, "2026-12-14T10:00:00Z"),
  tx("ref_nov_001", 300, "2026-11-03T12:00:00Z"),
  tx("ref_nov_001", 300, "2026-11-03T12:00:00Z"), // same charge twice in the ledger
  tx("ref_plat_02", 2000, "2026-11-10T09:00:00Z", { category: "platinum" }),
  tx("ref_unver_3", 300, "2026-11-11T09:00:00Z", { serverVerified: false }),
  { type: "spend", amount: -5, createdAt: "2026-11-12T00:00:00Z" },
  tx("bad ref!", 300, "2026-11-12T00:00:00Z"),
  tx("ref_zero_04", 0, "2026-11-12T00:00:00Z"),
], [
  { transactionReference: "ref_dec_000", status: "processed" },
  { transactionReference: "ref_plat_02", status: "pending" },
]);
assert.deepEqual(plan.map((p) => p.reference), ["ref_nov_001", "ref_plat_02"], "already-refunded, duplicate, unverified and invalid rows are skipped; pending refunds still count");
assert.deepEqual(summarize(plan), { payments: 2, totalNGN: 2300, byCategory: { coins: 300, platinum: 2000 }, byMonth: { "2026-11": 2300 } });
assert.equal(planSweep([], []).length, 0);

assert.throws(() => parseArgs(["node", "x", "--project-id", "a"]), /must both be supplied/);
assert.throws(() => parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "b"]), /must both be supplied/);
assert.equal(parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "a"]).apply, false, "dry run by default");
assert.equal(parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "a", "--apply"]).apply, true);
console.log("Refund sweep planning tests passed.");

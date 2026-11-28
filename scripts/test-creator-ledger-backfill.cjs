"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { planLedgerBackfill, CHAPTER_UNLOCK_BPS } = require("./creator-ledger-backfill-plan.cjs");

// The script's share must match the published config.
assert.match(fs.readFileSync("lib/earningsConfig.ts", "utf8"), new RegExp(`chapterUnlock: ${CHAPTER_UNLOCK_BPS}\\b`));

const base = { category: "chapter_unlock", type: "spend", serverVerified: true, coinAccountingVersion: 2, userId: "reader", relatedMangaId: "w", createdAt: "2026-10-05T10:00:00.000Z" };
const plan = planLedgerBackfill({
  transactions: [
    { ...base, id: "ok", cashEligibleValueNGN: 43.75 },
    { ...base, id: "legacy", coinAccountingVersion: undefined, cashEligibleCoins: 10 },
    { ...base, id: "unpriced", cashEligibleValueNGN: 0 },
    { ...base, id: "self", userId: "author", cashEligibleValueNGN: 10 },
    { ...base, id: "classic", relatedMangaId: "classic", cashEligibleValueNGN: 10 },
    { ...base, id: "client", serverVerified: false, cashEligibleValueNGN: 10 },
    { ...base, id: "new", cashEligibleValueNGN: 10, creatorLedgerEntryId: "unlock_new", creatorEarningKobo: 700 },
  ],
  series: { w: { authorId: "author", title: "W" }, classic: { authorId: "author", isClassic: true } },
  users: { author: { isCreator: true } },
  legacyRuns: [{ id: "2026-09", period: "2026-09", creators: [{ uid: "author", status: "paid", finalPayoutNGN: 12.5, paidAt: "2026-10-01T00:00:00Z" }, { uid: "x", status: "failed", finalPayoutNGN: 5 }] }],
});
assert.equal(plan.entries.length, 1, "only verified, pre-ledger, third-party unlocks are credited");
assert.deepEqual({ uid: plan.entries[0].uid, amountKobo: plan.entries[0].amountKobo, period: plan.entries[0].period, entryId: plan.entries[0].entryId },
  { uid: "author", amountKobo: 3062, period: "2026-10", entryId: "backfill_unlock_ok" });
assert.deepEqual(plan.excludedByReason, {
  legacy_unpriced_no_cash_proof: 1, no_verified_cost_basis: 1, self_unlock: 1,
  unknown_or_unowned_series: 1, not_server_verified: 1, already_on_ledger: 1,
});
assert.equal(plan.summary.legacyPaidKobo, 1250, "legacy paid payouts are reported");
assert.equal(plan.summary.legacyPayoutsIncluded, false);

const withPayouts = planLedgerBackfill({ transactions: [], series: {}, users: {}, legacyRuns: [{ id: "2026-09", period: "2026-09", creators: [{ uid: "author", status: "paid", finalPayoutNGN: 12.5 }] }], includeLegacyPayouts: true });
assert.equal(withPayouts.entries[0].type, "payout_direct");
assert.equal(withPayouts.entries[0].amountKobo, -1250);
assert.deepEqual(withPayouts.summary.negativeBalances, [{ uid: "author", kobo: -1250 }], "negative results are surfaced for review");

const script = fs.readFileSync("scripts/migrate-creator-ledger.cjs", "utf8");
assert.match(script, /if \(!args\.apply\)/, "dry run is the default");
assert.match(script, /args\.projectId !== args\.confirmProject/, "project guard");
assert.match(script, /batch\.create\(/, "deterministic ids + create() make re-runs idempotent");
console.log("Creator ledger backfill plan: verified-only credits, exclusions, legacy payout handling and safety guards passed.");

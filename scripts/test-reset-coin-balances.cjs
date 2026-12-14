"use strict";
/** scripts/reset-coin-balances.cjs: who is reset, who is protected, and what a reset writes. */
const assert = require("node:assert/strict");
const { planReset, parseArgs } = require("./reset-coin-balances.cjs");

assert.equal(planReset({ coins: 0, paidCoins: 0, bonusCoins: 0 }, {}, []), null, "empty wallets are left alone");
assert.equal(planReset({}, {}, []), null);

const refunded = { kind: "coins", reference: "r1", amountNGN: 1000, refundStatus: "processed", settledAt: "2026-10-01T00:00:00Z" };
const notRefunded = { kind: "coins", reference: "r2", amountNGN: 2500, settledAt: "2026-12-10T00:00:00Z" };
const platinum = { kind: "platinum", reference: "p1", amountNGN: 5000 };

const p = planReset({ coins: 120, paidCoins: 120, bonusCoins: 0 }, { pricedPaidCoins: 100, paidCoinCostBasisNGN: 1000, paidCoinNetBasisNGN: 900, coinRefundHold: true, coinRefundHoldCount: 1, coinRefundReviewRequired: true }, [refunded, platinum]);
assert.equal(p.removed, 120);
assert.deepEqual(p.profileAfter, { coins: 0, paidCoins: 0, bonusCoins: 0 });
assert.deepEqual(p.controlAfter, { pricedPaidCoins: 0, paidCoinCostBasisNGN: 0, paidCoinNetBasisNGN: 0, coinRefundHold: false, coinRefundHoldCount: 0, coinRefundReviewRequired: false }, "cost basis and refund locks go with the coins");
assert.equal(p.before.paidCoinCostBasisNGN, 1000, "old values are kept for the backup");
assert.deepEqual(p.unrefunded, [], "a refunded purchase does not protect the wallet");
assert.equal(p.purchases, 1, "only coin purchases count");

const q = planReset({ coins: 50, paidCoins: 50, bonusCoins: 0 }, {}, [refunded, notRefunded]);
assert.deepEqual(q.unrefunded, [{ reference: "r2", amountNGN: 2500, settledAt: "2026-12-10T00:00:00Z" }], "a purchase Paystack hasn't reported refunded is flagged");

const legacy = planReset({ coins: 30 }, undefined, undefined);
assert.equal(legacy.removed, 30, "legacy balances with no purchase record are reset");
assert.deepEqual(legacy.unrefunded, []);

const lockedOnly = planReset({ coins: 0 }, { coinRefundHold: true }, []);
assert.equal(lockedOnly.removed, 0, "a leftover refund lock on an empty wallet is cleared too");

assert.throws(() => parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "b"]), /must both be supplied and match/);
assert.throws(() => parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "a", "--yes"]), /Unknown argument/);
assert.deepEqual(parseArgs(["node", "x", "--project-id", "a", "--confirm-project", "a"]), { apply: false, includeUnrefunded: false, projectId: "a", confirmProject: "a" }, "dry run by default");

console.log("Coin reset: empty wallets untouched, balances/cost basis/refund locks zeroed with a backup, unrefunded purchases protected, legacy balances reset, dry run by default.");

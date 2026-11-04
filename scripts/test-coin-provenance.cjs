const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync("lib/server/coinWallet.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const moduleObject = { exports: {} };
class MockHttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
vm.runInNewContext(compiled, {
  module: moduleObject, exports: moduleObject.exports, Math, Number, Error,
  require(id) {
    if (id === "./firebaseAdmin") return { HttpError: MockHttpError };
    throw new Error("Unexpected wallet dependency: " + id);
  },
});
const { readCoinWallet, mergeCoinWalletProfile, spendPurchasedCoinWallet, spendPhantomCoinWallet, creditBonusCoins, creditMixedCoins, coinWalletPatch, coinWalletControlPatch, coinSpendLedgerFields } = moduleObject.exports;

const forgedProfile = mergeCoinWalletProfile({ coins: 100, paidCoins: 100, bonusCoins: 0, pricedPaidCoins: 100, paidCoinCostBasisNGN: 600 }, {});
assert.equal(readCoinWallet(forgedProfile).pricedPaid, 0, "public profile fields cannot forge cost basis");
assert.equal(readCoinWallet(forgedProfile).costBasisNGN, 0);
const trustedProfile = mergeCoinWalletProfile({ coins: 100, paidCoins: 100, bonusCoins: 0 }, { pricedPaidCoins: 100, paidCoinCostBasisNGN: 500 });
assert.equal(readCoinWallet(trustedProfile).pricedPaid, 100);
assert.equal(readCoinWallet(trustedProfile).costBasisNGN, 500);

const legacy = readCoinWallet({ coins: 120 });
assert.deepEqual({ ...legacy }, { total: 120, paid: 0, bonus: 120, pricedPaid: 0, costBasisNGN: 0 });

const purchased = creditMixedCoins({ coins: 120 }, 60, 50);
assert.deepEqual({ ...purchased }, { total: 180, paid: 50, bonus: 130, pricedPaid: 0, costBasisNGN: 0 });
assert.deepEqual({ ...coinWalletPatch(purchased) }, { coins: 180, paidCoins: 50, bonusCoins: 130 });
assert.deepEqual({ ...coinWalletControlPatch(purchased) }, { pricedPaidCoins: 0, paidCoinCostBasisNGN: 0 });

const spentPhantom = spendPhantomCoinWallet({ coins: 180, paidCoins: 50, bonusCoins: 130 }, 40);
assert.deepEqual(
  { total: spentPhantom.total, paid: spentPhantom.paid, bonus: spentPhantom.bonus,
    pricedPaid: spentPhantom.pricedPaid, costBasisNGN: spentPhantom.costBasisNGN,
    paidSpent: spentPhantom.paidSpent, bonusSpent: spentPhantom.bonusSpent,
    pricedPaidSpent: spentPhantom.pricedPaidSpent, costBasisSpentNGN: spentPhantom.costBasisSpentNGN },
  { total: 140, paid: 50, bonus: 90, pricedPaid: 0, costBasisNGN: 0,
    paidSpent: 0, bonusSpent: 40, pricedPaidSpent: 0, costBasisSpentNGN: 0 }
);

const spentPurchased = spendPurchasedCoinWallet({ coins: 180, paidCoins: 50, bonusCoins: 130 }, 40);
assert.deepEqual(
  { total: spentPurchased.total, paid: spentPurchased.paid, bonus: spentPurchased.bonus,
    pricedPaid: spentPurchased.pricedPaid, costBasisNGN: spentPurchased.costBasisNGN,
    paidSpent: spentPurchased.paidSpent, bonusSpent: spentPurchased.bonusSpent,
    pricedPaidSpent: spentPurchased.pricedPaidSpent, costBasisSpentNGN: spentPurchased.costBasisSpentNGN },
  { total: 140, paid: 10, bonus: 130, pricedPaid: 0, costBasisNGN: 0,
    paidSpent: 40, bonusSpent: 0, pricedPaidSpent: 0, costBasisSpentNGN: 0 }
);

// Neither bucket may borrow from the other, even when the combined balance is sufficient.
assert.throws(
  () => spendPurchasedCoinWallet({ coins: 180, paidCoins: 50, bonusCoins: 130 }, 51),
  /INSUFFICIENT_PAID_BALANCE/
);
assert.throws(
  () => spendPhantomCoinWallet({ coins: 180, paidCoins: 50, bonusCoins: 130 }, 131),
  /INSUFFICIENT_PHANTOM_BALANCE/
);

// Spending Phantom Coins never changes the existing purchased balance.
assert.equal(spentPhantom.paid, 50);
assert.equal(spentPurchased.bonus, 130);

const referral = creditBonusCoins({ coins: 25, paidCoins: 20, bonusCoins: 5 }, 30);
assert.deepEqual({ ...referral }, { total: 55, paid: 20, bonus: 35, pricedPaid: 0, costBasisNGN: 0 });

const tipped = creditMixedCoins({ coins: 10, paidCoins: 10, bonusCoins: 0 }, 8.5, 4.25);
assert.deepEqual({ ...tipped }, { total: 18.5, paid: 14.25, bonus: 4.25, pricedPaid: 0, costBasisNGN: 0 });


const clientSource = fs.readFileSync("lib/coinBalances.ts", "utf8");
const clientCompiled = ts.transpileModule(clientSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const clientModule = { exports: {} };
vm.runInNewContext(clientCompiled, { module: clientModule, exports: clientModule.exports });
const { getCoinBalances } = clientModule.exports;

assert.deepEqual(
  { ...getCoinBalances({ coins: 180, paidCoins: 50, bonusCoins: 130 }) },
  { purchased: 50, phantom: 130 }
);
assert.deepEqual(
  { ...getCoinBalances({ coins: 120 }) },
  { purchased: 0, phantom: 120 }
);
assert.deepEqual(
  { ...getCoinBalances({ coins: 100, paidCoins: 70, bonusCoins: 10 }) },
  { purchased: 0, phantom: 100 }
);

const inconsistent = readCoinWallet({ coins: 100, paidCoins: 70, bonusCoins: 10 });
assert.deepEqual({ ...inconsistent }, { total: 100, paid: 0, bonus: 100, pricedPaid: 0, costBasisNGN: 0 });

assert.throws(
  () => spendPurchasedCoinWallet({ coins: 10, paidCoins: 0, bonusCoins: 10 }, 1),
  /INSUFFICIENT_PAID_BALANCE/
);
assert.throws(
  () => spendPhantomCoinWallet({ coins: 10, paidCoins: 0, bonusCoins: 10 }, 11),
  /INSUFFICIENT_PHANTOM_BALANCE/
);
const accountingSource = fs.readFileSync("lib/coinAccounting.ts", "utf8");
const accountingCompiled = ts.transpileModule(accountingSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const accountingModule = { exports: {} };
vm.runInNewContext(accountingCompiled, {
  module: accountingModule, exports: accountingModule.exports, Math, Number,
});
const { getTransactionCoinBreakdown } = accountingModule.exports;

assert.deepEqual(
  { ...getTransactionCoinBreakdown({
    amount: 60, type: "purchase", category: "coins", serverVerified: true,
    paidCoinsCredited: 50, bonusCoinsCredited: 10,
  }) },
  { purchased: 50, phantom: 10, unclassified: 0 }
);
assert.deepEqual(
  { ...getTransactionCoinBreakdown({
    amount: -10, type: "spend", category: "chapter_unlock",
    cashEligibleCoins: 10, serverVerified: true,
  }) },
  { purchased: 10, phantom: 0, unclassified: 0 }
);
assert.deepEqual(
  { ...getTransactionCoinBreakdown({
    amount: -10, type: "spend", category: "example_mixed",
    cashEligibleCoins: 6, serverVerified: true,
  }) },
  { purchased: 6, phantom: 4, unclassified: 0 }
);
assert.deepEqual(
  { ...getTransactionCoinBreakdown({
    amount: -10, type: "spend", category: "chapter_unlock",
    paidCoinsSpent: 10, cashEligibleCoins: 4, coinAccountingVersion: 2, serverVerified: true,
  }) },
  { purchased: 10, phantom: 0, unclassified: 0 }
);
assert.deepEqual(
  { ...getTransactionCoinBreakdown({
    amount: 5, type: "reward", category: "referral", serverVerified: true,
  }) },
  { purchased: 0, phantom: 5, unclassified: 0 }
);
assert.deepEqual(
  { ...getTransactionCoinBreakdown({
    amount: 5, type: "reward", category: "ad_reward", serverVerified: true,
  }) },
  { purchased: 0, phantom: 5, unclassified: 0 }
);
assert.deepEqual(
  { ...getTransactionCoinBreakdown({
    amount: -45, type: "spend", category: "profile_cover_style",
    cashEligibleCoins: 0, serverVerified: true,
  }) },
  { purchased: 0, phantom: 45, unclassified: 0 }
);

// Missing or unverified provenance must never be guessed as cash-backed.
assert.deepEqual(
  { ...getTransactionCoinBreakdown({ amount: 8, type: "reward", category: "legacy" }) },
  { purchased: 0, phantom: 0, unclassified: 8 }
);
assert.deepEqual(
  { ...getTransactionCoinBreakdown({
    amount: 5, type: "spend", category: "tip", cashEligibleCoins: 5,
  }) },
  { purchased: 0, phantom: 0, unclassified: 5 }
);

// New paid lots retain exact verified purchase cost basis in the private wallet control.
const packA = creditMixedCoins({ coins: 0, paidCoins: 0, bonusCoins: 0 }, 50, 50, 50, 300);
const packB = creditMixedCoins({
  coins: packA.total, paidCoins: packA.paid, bonusCoins: packA.bonus,
  pricedPaidCoins: packA.pricedPaid, paidCoinCostBasisNGN: packA.costBasisNGN,
}, 130, 130, 130, 700);
assert.equal(packB.pricedPaid, 180);
assert.equal(packB.costBasisNGN, 1000);
assert.deepEqual({ ...coinWalletPatch(packB) }, { coins: 180, paidCoins: 180, bonusCoins: 0 });
assert.deepEqual({ ...coinWalletControlPatch(packB) }, { pricedPaidCoins: 180, paidCoinCostBasisNGN: 1000 });

const tippedPriced = creditMixedCoins({ coins: 0, paidCoins: 0, bonusCoins: 0 }, 85, 85, 85, 297.5);
assert.equal(tippedPriced.paid, 85);
assert.equal(tippedPriced.pricedPaid, 85);
assert.equal(tippedPriced.costBasisNGN, 297.5);

const withLegacy = { coins: 980, paidCoins: 900, bonusCoins: 80, pricedPaidCoins: 800, paidCoinCostBasisNGN: 3500 };
const legacyFirst = spendPurchasedCoinWallet(withLegacy, 100);
assert.equal(legacyFirst.paid, 800);
assert.equal(legacyFirst.pricedPaid, 800);
assert.equal(legacyFirst.costBasisNGN, 3500);
assert.equal(legacyFirst.pricedPaidSpent, 0);
assert.equal(legacyFirst.costBasisSpentNGN, 0);

const pricedSpend = spendPurchasedCoinWallet(mergeCoinWalletProfile(coinWalletPatch(legacyFirst), coinWalletControlPatch(legacyFirst)), 100);
assert.equal(pricedSpend.pricedPaidSpent, 100);
assert.equal(pricedSpend.costBasisSpentNGN, 437.5);
assert.equal(pricedSpend.pricedPaid, 700);
assert.equal(pricedSpend.costBasisNGN, 3062.5);
assert.deepEqual({ ...coinSpendLedgerFields(pricedSpend) }, {
  coinAccountingVersion: 2, paidCoinsSpent: 100, pricedPaidCoinsSpent: 100,
  cashEligibleCoins: 100, cashEligibleValueNGN: 437.5,
});

const finalSpend = spendPurchasedCoinWallet({
  coins: 700, paidCoins: 700, bonusCoins: 0, pricedPaidCoins: 700, paidCoinCostBasisNGN: 3062.5,
}, 700);
assert.equal(finalSpend.pricedPaid, 0);
assert.equal(finalSpend.costBasisNGN, 0);
assert.equal(finalSpend.costBasisSpentNGN, 3062.5);

console.log("Purchased, Phantom, and NGN cost-basis coin tests passed.");


// V2 tip receipts transfer purchased value but must not create an immediate
// cash payout. The payout calculator explicitly ignores only the versioned
// receipt; legacy tip rewards retain their historical treatment.
const earningsSource = fs.readFileSync("lib/earnings.ts", "utf8");
assert.match(earningsSource, /if \(tx\.tipAccountingVersion === 2\) return;/);
const tipRouteSource = fs.readFileSync("app/api/tip-creator/route.ts", "utf8");
const settlementSource = fs.readFileSync("lib/server/settlePaystackCharge.ts", "utf8");
const rulesSource = fs.readFileSync("firestore.rules", "utf8");
const financeSource = fs.readFileSync("lib/accounting.ts", "utf8");
assert.match(earningsSource, /unlockValueNGNByCreator/);
assert.match(earningsSource, /cashEligibleValueNGN/);
assert.match(earningsSource, /platinumRevenueNGN \+= Math.max\(0, tx\.cashEligibleValueNGN\)/);
assert.match(financeSource, /tx\.coinAccountingVersion === 2/);
assert.match(tipRouteSource, /const pricedTransferRatio = senderWallet\.pricedPaidSpent > 0/);
assert.match(tipRouteSource, /coinWalletControlPatch\(creatorWallet\)/);
assert.match(tipRouteSource, /tipAccountingVersion: 2/);
assert.match(tipRouteSource, /transferredPurchasedCoins: creatorShare/);
assert.match(tipRouteSource, /cashEligibleCoins: transferredPricedCoins/);
assert.match(settlementSource, /entitlement\.paidCoins, entitlement\.expectedNGN/);
assert.match(settlementSource, /coinWalletControlPatch\(credited\)/);
assert.match(rulesSource, /match \/coinWalletControls\/\{uid\}/);
assert.match(rulesSource, /next\.get\('pricedPaidCoins', 0\) == prev\.get\('pricedPaidCoins', 0\)/);
assert.match(rulesSource, /next\.get\('paidCoinCostBasisNGN', 0\) == prev\.get\('paidCoinCostBasisNGN', 0\)/);

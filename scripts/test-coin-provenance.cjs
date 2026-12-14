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
const walletExports = moduleObject.exports;
const { readCoinWallet, mergeCoinWalletProfile, spendPurchasedCoinWallet, creditMixedCoins, coinWalletPatch, coinWalletControlPatch, coinSpendLedgerFields } = walletExports;

// Real-money economy: the wallet can no longer mint or spend free ("bonus"/Phantom) coins at all.
assert.equal(walletExports.creditBonusCoins, undefined, "no helper may mint free coins");
assert.equal(walletExports.spendPhantomCoinWallet, undefined, "no Phantom spend path remains");

const forgedProfile = mergeCoinWalletProfile({ coins: 100, paidCoins: 100, bonusCoins: 0, pricedPaidCoins: 100, paidCoinCostBasisNGN: 600 }, {});
assert.equal(readCoinWallet(forgedProfile).pricedPaid, 0, "public profile fields cannot forge cost basis");
assert.equal(readCoinWallet(forgedProfile).costBasisNGN, 0);
const trustedProfile = mergeCoinWalletProfile({ coins: 100, paidCoins: 100, bonusCoins: 0 }, { pricedPaidCoins: 100, paidCoinCostBasisNGN: 500 });
assert.equal(readCoinWallet(trustedProfile).pricedPaid, 100);
assert.equal(readCoinWallet(trustedProfile).costBasisNGN, 500);

const legacy = readCoinWallet({ coins: 120 });
assert.deepEqual({ ...legacy }, { total: 120, paid: 0, bonus: 120, pricedPaid: 0, costBasisNGN: 0, netBasisNGN: 0 });

const purchased = creditMixedCoins({ coins: 120 }, 60, 50);
assert.deepEqual({ ...purchased }, { total: 180, paid: 50, bonus: 130, pricedPaid: 0, costBasisNGN: 0, netBasisNGN: 0 });
assert.deepEqual({ ...coinWalletPatch(purchased) }, { coins: 180, paidCoins: 50, bonusCoins: 130 });
assert.deepEqual({ ...coinWalletControlPatch(purchased) }, { pricedPaidCoins: 0, paidCoinCostBasisNGN: 0, paidCoinNetBasisNGN: 0 });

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
// Spending Purchased Coins never touches a legacy bonus bucket (it is retired, not spendable).
assert.equal(spentPurchased.bonus, 130);

// Net value (after VAT and fees) travels with priced coins and is spent proportionally.
{
  const bought = creditMixedCoins({ coins: 0, paidCoins: 0, bonusCoins: 0 }, 100, 100, 100, 437.5, 400);
  assert.equal(bought.netBasisNGN, 400);
  const control = coinWalletControlPatch(bought);
  assert.equal(control.paidCoinNetBasisNGN, 400);
  const spend = spendPurchasedCoinWallet(mergeCoinWalletProfile(coinWalletPatch(bought), control), 25);
  assert.equal(spend.netBasisSpentNGN, 100);
  assert.equal(spend.costBasisSpentNGN, 109.38);
  assert.equal(spend.netBasisNGN, 300);
  assert.equal(coinSpendLedgerFields(spend).netValueNGN, 100);
  // A forged net above the price paid is ignored in favour of the estimate.
  const forged = readCoinWallet(mergeCoinWalletProfile({ coins: 10, paidCoins: 10, bonusCoins: 0 }, { pricedPaidCoins: 10, paidCoinCostBasisNGN: 50, paidCoinNetBasisNGN: 999 }));
  assert.ok(forged.netBasisNGN < 50);
}

const tipped = creditMixedCoins({ coins: 10, paidCoins: 10, bonusCoins: 0 }, 8.5, 4.25);
assert.deepEqual({ ...tipped }, { total: 18.5, paid: 14.25, bonus: 4.25, pricedPaid: 0, costBasisNGN: 0, netBasisNGN: 0 });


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
assert.deepEqual({ ...inconsistent }, { total: 100, paid: 0, bonus: 100, pricedPaid: 0, costBasisNGN: 0, netBasisNGN: 0 });

assert.throws(
  () => spendPurchasedCoinWallet({ coins: 10, paidCoins: 0, bonusCoins: 10 }, 1),
  /INSUFFICIENT_PAID_BALANCE/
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
{
  const { paidCoinNetBasisNGN, ...gross } = coinWalletControlPatch(packB);
  assert.deepEqual(gross, { pricedPaidCoins: 180, paidCoinCostBasisNGN: 1000 });
  assert.ok(paidCoinNetBasisNGN > 0 && paidCoinNetBasisNGN < 1000, "net value is below the price paid");
}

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
  cashEligibleCoins: 100, cashEligibleValueNGN: 437.5, netValueNGN: pricedSpend.netBasisSpentNGN,
});
assert.ok(pricedSpend.netBasisSpentNGN > 0 && pricedSpend.netBasisSpentNGN < 437.5, "creators are paid from the net, never the gross");

const finalSpend = spendPurchasedCoinWallet({
  coins: 700, paidCoins: 700, bonusCoins: 0, pricedPaidCoins: 700, paidCoinCostBasisNGN: 3062.5,
}, 700);
assert.equal(finalSpend.pricedPaid, 0);
assert.equal(finalSpend.costBasisNGN, 0);
assert.equal(finalSpend.costBasisSpentNGN, 3062.5);

console.log("Purchased, Phantom, and NGN cost-basis coin tests passed.");


// Creator cash comes ONLY from the verified NGN cost basis of Purchased Coins actually spent, and
// is posted to the creator ledger inside the same transaction as the spend. Tips (v3) are cash
// earnings for the creator and never ALSO hand them spendable Purchased Coins (no double value).
const unlockRouteSource = fs.readFileSync("app/api/chapters/unlock/route.ts", "utf8");
const tipRouteSource = fs.readFileSync("app/api/tip-creator/route.ts", "utf8");
const settlementSource = fs.readFileSync("lib/server/settlePaystackCharge.ts", "utf8");
const rulesSource = fs.readFileSync("firestore.rules", "utf8");
assert.match(unlockRouteSource, /shareOfKobo\(ngnToKobo\(walletAfter\.netBasisSpentNGN\), CREATOR_SHARE_BPS\.chapterUnlock\)/);
assert.match(unlockRouteSource, /postEntryInTransaction\(tx, db,/);
assert.match(unlockRouteSource, /creatorUid !== caller\.uid/, "self-unlocks never earn");
assert.match(tipRouteSource, /shareOfKobo\(ngnToKobo\(senderWallet\.netBasisSpentNGN\), CREATOR_SHARE_BPS\.tip\)/);
assert.match(tipRouteSource, /postEntryInTransaction\(tx, db,/);
assert.match(tipRouteSource, /tipAccountingVersion: 3/);
assert.doesNotMatch(tipRouteSource, /creditMixedCoins/, "tips must not credit the creator Purchased Coins as well as cash");
assert.match(tipRouteSource, /paidCoinsCredited: 0/);
assert.ok(!fs.existsSync("lib/earnings.ts"), "the scan-based earnings calculator is replaced by the ledger");

// No route mints coins: only verified Paystack settlement credits a wallet, and every pack's coins
// are Purchased (no promotional "bonus" coins).
const catalogSource = fs.readFileSync("lib/catalog.ts", "utf8");
for (const m of catalogSource.matchAll(/bonus:\s*(\d+)/g)) assert.equal(m[1], "0", "coin packs carry no free bonus coins");
// app/api/ads is now ÍléOtaku Ads (advertisers pay us); it must never touch a coin wallet, unlike
// the removed rewarded-ads route that used to live there.
const adRoutes = require("node:child_process").execSync("grep -rlE 'coinWallet|creditMixedCoins|coins:' app/api/ads lib/server/adCampaigns.ts || true").toString().trim();
assert.equal(adRoutes, "", "ad routes must not credit coins: " + adRoutes);
for (const removed of ["app/api/ads/reward", "app/api/ads/complete", "app/api/coins/reading-reward", "lib/server/adRewards.ts", "components/monetisation/CoinRoulette.tsx"]) {
  assert.ok(!fs.existsSync(removed), removed + " (free-coin source) must stay removed");
}
const mintSites = require("node:child_process").execSync("grep -rln 'creditMixedCoins(' app lib --include=*.ts || true").toString().trim().split("\n").filter(Boolean)
  .filter((f) => f !== "lib/server/coinWallet.ts");
assert.deepEqual(mintSites, ["lib/server/settlePaystackCharge.ts"], "only verified Paystack settlement may credit coins");
const storeRoute = fs.readFileSync("app/api/coins/store/route.ts", "utf8");
assert.doesNotMatch(storeRoute, /spendPhantom|creditBonus/, "cosmetics are paid with Purchased Coins");
assert.match(storeRoute, /type: "sticker_sale"/, "sticker creators earn real money through the ledger");
assert.match(settlementSource, /entitlement\.paidCoins, entitlement\.expectedNGN/);
assert.match(settlementSource, /coinWalletControlPatch\(credited\)/);
assert.match(rulesSource, /match \/coinWalletControls\/\{uid\}/);
assert.match(rulesSource, /next\.get\('pricedPaidCoins', 0\) == prev\.get\('pricedPaidCoins', 0\)/);
assert.match(rulesSource, /next\.get\('paidCoinCostBasisNGN', 0\) == prev\.get\('paidCoinCostBasisNGN', 0\)/);

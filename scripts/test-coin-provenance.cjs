const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync("lib/server/coinWallet.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const moduleObject = { exports: {} };
vm.runInNewContext(compiled, { module: moduleObject, exports: moduleObject.exports });
const { readCoinWallet, spendCoinWallet, creditBonusCoins, creditMixedCoins, coinWalletPatch } = moduleObject.exports;

const legacy = readCoinWallet({ coins: 120 });
assert.deepEqual({ ...legacy }, { total: 120, paid: 0, bonus: 120 });

const purchased = creditMixedCoins({ coins: 120 }, 60, 50);
assert.deepEqual({ ...purchased }, { total: 180, paid: 50, bonus: 130 });
assert.deepEqual({ ...coinWalletPatch(purchased) }, { coins: 180, paidCoins: 50, bonusCoins: 130 });

const spentPromoFirst = spendCoinWallet({ coins: 180, paidCoins: 50, bonusCoins: 130 }, 40);
assert.deepEqual(
  { total: spentPromoFirst.total, paid: spentPromoFirst.paid, bonus: spentPromoFirst.bonus,
    paidSpent: spentPromoFirst.paidSpent, bonusSpent: spentPromoFirst.bonusSpent },
  { total: 140, paid: 50, bonus: 90, paidSpent: 0, bonusSpent: 40 }
);

const spentPaidAfterPromo = spendCoinWallet({ coins: 180, paidCoins: 50, bonusCoins: 130 }, 150);
assert.deepEqual(
  { total: spentPaidAfterPromo.total, paid: spentPaidAfterPromo.paid, bonus: spentPaidAfterPromo.bonus,
    paidSpent: spentPaidAfterPromo.paidSpent, bonusSpent: spentPaidAfterPromo.bonusSpent },
  { total: 30, paid: 30, bonus: 0, paidSpent: 20, bonusSpent: 130 }
);

const referral = creditBonusCoins({ coins: 25, paidCoins: 20, bonusCoins: 5 }, 30);
assert.deepEqual({ ...referral }, { total: 55, paid: 20, bonus: 35 });

const tipped = creditMixedCoins({ coins: 10, paidCoins: 10, bonusCoins: 0 }, 8.5, 4.25);
assert.deepEqual({ ...tipped }, { total: 18.5, paid: 14.25, bonus: 4.25 });

const inconsistent = readCoinWallet({ coins: 100, paidCoins: 70, bonusCoins: 10 });
assert.deepEqual({ ...inconsistent }, { total: 100, paid: 0, bonus: 100 });

assert.throws(() => spendCoinWallet({ coins: 10 }, 11), /INSUFFICIENT_BALANCE/);
console.log("Coin provenance wallet tests passed.");

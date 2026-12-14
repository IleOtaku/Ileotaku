"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const crypto = require("node:crypto");

const records = new Map([
  ["paystackCharges/payment-ref-0001", { uid: "buyer", kind: "coins", amountNGN: 300 }],
  ["users/buyer", { coins: 60, paidCoins: 50, bonusCoins: 10 }],
  ["coinWalletControls/buyer", { pricedPaidCoins: 50, paidCoinCostBasisNGN: 300 }],
  ["paystackCharges/payment-ref-0002", { uid: "buyer-two", kind: "coins", amountNGN: 300 }],
  ["users/buyer-two", { coins: 50, paidCoins: 50, bonusCoins: 0 }],
  ["coinWalletControls/buyer-two", { pricedPaidCoins: 50, paidCoinCostBasisNGN: 300 }],
]);
function doc(path) { return { path }; }
function query(path, filters = []) {
  return {
    where: (field, op, value) => query(path, [...filters, [field, op, value]]),
    limit: () => query(path, filters),
    async get() {
      const docs = [...records.entries()]
        .filter(([key, value]) => key.startsWith(path + "/") && key.split("/").length === 2
          && filters.every(([field, , want]) => value[field] === want))
        .map(([key, value]) => ({ id: key.split("/")[1], data: () => structuredClone(value) }));
      return { docs };
    },
  };
}
function collection(path) { return { doc: id => doc(path + "/" + id), ...query(path) }; }
const db = {
  collection,
  async runTransaction(work) {
    const writes = [];
    const tx = {
      async get(ref) {
        const value = records.get(ref.path);
        return { exists: value !== undefined, data: () => value ? structuredClone(value) : undefined };
      },
      update(ref, value) { writes.push({ op: "update", ref, value }); },
      set(ref, value, options = {}) { writes.push({ op: "set", ref, value, merge: options.merge === true }); },
    };
    const result = await work(tx);
    for (const write of writes) {
      const previous = records.get(write.ref.path) ?? {};
      records.set(write.ref.path, write.op === "update" || write.merge
        ? { ...previous, ...structuredClone(write.value) }
        : structuredClone(write.value));
    }
    return result;
  },
};
const helperSource = fs.readFileSync("lib/server/handlePaystackRefund.ts", "utf8");
const helperJs = ts.transpileModule(helperSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const helperModule = { exports: {} };
const helperContext = vm.createContext({
  module: helperModule, exports: helperModule.exports,
  require(id) {
    if (id === "server-only") return {};
    if (id === "crypto") return crypto;
    if (id === "@/lib/server/firebaseAdmin") return { adminDb: () => db };
    throw new Error("Unexpected dependency: " + id);
  },
  console, Date, Number, Set, Promise,
});
vm.runInContext(helperJs, helperContext);
const { handlePaystackRefundEvent } = helperModule.exports;

const walletSource = fs.readFileSync("lib/server/coinWallet.ts", "utf8");
const walletJs = ts.transpileModule(walletSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const walletModule = { exports: {} };
class MockHttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
vm.runInNewContext(walletJs, {
  module: walletModule, exports: walletModule.exports, Math, Number, Error,
  require(id) {
    if (id === "./firebaseAdmin") return { HttpError: MockHttpError };
    throw new Error("Unexpected wallet dependency: " + id);
  },
});
const { spendPurchasedCoinWallet } = walletModule.exports;

async function main() {
  const event = {
    id: 7001, transaction_reference: "payment-ref-0001",
    amount: "30000", currency: "NGN", status: "pending",
  };
  let result = await handlePaystackRefundEvent(event);
  assert.equal(result.matched, true);
  assert.equal(records.get("coinWalletControls/buyer").coinRefundHold, true);
  assert.equal(records.get("coinWalletControls/buyer").coinRefundHoldCount, 1);
  assert.equal(records.get("coinWalletControls/buyer").pricedPaidCoins, 50, "pending refund must preserve priced coin quantity");
  assert.equal(records.get("coinWalletControls/buyer").paidCoinCostBasisNGN, 300, "pending refund must preserve NGN basis");
  assert.equal(records.get("users/buyer").paidCoins, 50, "pending refund must not mutate paid balance");

  await handlePaystackRefundEvent(event);
  assert.equal(records.get("coinWalletControls/buyer").coinRefundHoldCount, 1, "duplicate webhook must not double-count holds");

  await handlePaystackRefundEvent({ ...event, status: "processing" });
  assert.equal(records.get("coinWalletControls/buyer").coinRefundHoldCount, 1);

  await handlePaystackRefundEvent({ ...event, status: "failed" });
  assert.equal(records.get("coinWalletControls/buyer").coinRefundHold, false, "failed refund releases the temporary hold");
  assert.equal(records.get("coinWalletControls/buyer").coinRefundHoldCount, 0);
  assert.equal(records.get("coinWalletControls/buyer").coinRefundReviewRequired, false);
  assert.equal(records.get("coinWalletControls/buyer").pricedPaidCoins, 50, "failed refund must preserve priced quantity");
  assert.equal(records.get("coinWalletControls/buyer").paidCoinCostBasisNGN, 300, "failed refund must preserve cost basis");

  const second = { ...event, id: 7002, status: "pending" };
  await handlePaystackRefundEvent(second);
  await handlePaystackRefundEvent({ ...second, status: "processed" });
  const profile = { ...records.get("users/buyer"), ...records.get("coinWalletControls/buyer") };
  assert.equal(profile.coinRefundHold, true);
  assert.equal(profile.coinRefundReviewRequired, true, "processed refund requires manual reconciliation");
  assert.equal(profile.paidCoins, 50, "refund webhook must never guess or rewrite a fungible paid balance");
  assert.equal(profile.pricedPaidCoins, 50, "refund reconciliation hold must preserve priced quantity");
  assert.equal(profile.paidCoinCostBasisNGN, 300, "refund reconciliation hold must preserve cost basis");
  assert.equal(records.get("users/buyer").coinRefundHold, undefined, "private refund state must not leak onto public user profiles");
  assert.throws(() => spendPurchasedCoinWallet(profile, 1), error =>
    error instanceof MockHttpError && error.status === 423 && /temporarily locked/.test(error.message));

  const duplicateTerminal = await handlePaystackRefundEvent({ ...second, status: "processed" });
  assert.equal(duplicateTerminal.recorded, false);
  await handlePaystackRefundEvent({ ...second, status: "failed" });
  assert.equal(records.get("coinWalletControls/buyer").coinRefundReviewRequired, true, "terminal processed refund cannot be downgraded");

  const ambiguous = {
    transaction_reference: "payment-ref-0002", amount: "30000",
    currency: "NGN", status: "pending",
  };
  await handlePaystackRefundEvent(ambiguous);
  await handlePaystackRefundEvent({ ...ambiguous, status: "failed" });
  assert.equal(records.get("coinWalletControls/buyer-two").coinRefundHold, true,
    "failure without a stable refund ID must not release a potentially shared partial-refund hold");
  assert.equal(records.get("coinWalletControls/buyer-two").coinRefundReviewRequired, true);

  // One refund seen twice with different identity fields (Paystack refund list has the id,
  // the webhook only the refund reference) must stay one record and one hold.
  records.set("paystackCharges/payment-ref-0003", { uid: "buyer-three", kind: "coins", amountNGN: 300 });
  await handlePaystackRefundEvent({ id: 9100, transaction_reference: "payment-ref-0003", amount: 30457, currency: "NGN", status: "processed" });
  const repeat = await handlePaystackRefundEvent({ refund_reference: "RF-3", transaction_reference: "payment-ref-0003", amount: "30457", currency: "NGN", status: "processed" });
  assert.equal(repeat.recorded, false, "same refund via the webhook is recognised as already processed");
  const third = [...records.entries()].filter(([key, value]) => key.startsWith("paystackRefunds/") && value.transactionReference === "payment-ref-0003");
  assert.equal(third.length, 1, "no duplicate refund record");
  assert.equal(third[0][1].reconciliationRequired, true);
  assert.equal(records.get("coinWalletControls/buyer-three").coinRefundHoldCount, 1, "no double hold");

  // A processed refund on a charge we never recorded still needs a person to look at it.
  await handlePaystackRefundEvent({ id: 9200, transaction_reference: "unknown-ref-0009", amount: 1000, currency: "NGN", status: "processed" });
  const orphan = [...records.values()].find((value) => value.transactionReference === "unknown-ref-0009");
  assert.equal(orphan.reconciliationRequired, true, "unmatched processed refunds are queued for review");
  assert.equal(orphan.matched, false);

  const invalid = await handlePaystackRefundEvent({ ...event, currency: "USD" });
  assert.equal(invalid.recorded, false, "non-NGN refund event must not mutate wallet state");
  console.log("Paystack refund guardrail tests passed.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });

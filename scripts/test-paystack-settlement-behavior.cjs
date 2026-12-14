"use strict";

/** Execute the actual settlement TS against a deterministic in-memory Firestore
 * transaction model. These are business-logic tests, not a Paystack sandbox.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const { randomUUID } = require("node:crypto");
const { loadTs } = require("./ts-loader.cjs");
const { FieldValue } = require("./fake-firestore.cjs");

const COIN_PACKS = [{ id: "starter", label: "Starter", coins: 50, bonus: 5, priceNGN: 300 }];
const PLATINUM_PLANS = [{ tier: "monthly", label: "Monthly", months: 1, priceNGN: 1500 }];
const catalog = { COIN_PACKS, PLATINUM_PLANS, WHITE_VERIFICATION_DAYS: 30, WHITE_VERIFICATION_PRICE_NGN: 2500 };
const records = new Map();
records.set("users/buyer", { coins: 20, platinumUntil: "2026-11-12T00:00:00.000Z" });
records.set("users/other", { coins: 4 });

function copy(v) { return structuredClone(v); }
function doc(path) {
  return {
    path,
    collection(name) { return collection(path + "/" + name); }
  };
}
function collection(path) {
  return { doc(id) { return doc(path + "/" + (id ?? randomUUID())); } };
}
let queue = Promise.resolve();
const db = {
  collection,
  runTransaction(work) {
    const run = async () => {
      const writes = [];
      const tx = {
        async get(ref) {
          const data = records.get(ref.path);
          return { exists: !!data, data: () => data ? copy(data) : undefined };
        },
        update(ref, data) { writes.push({ ref, data, op: "update" }); },
        set(ref, data) { writes.push({ ref, data, op: "set" }); },
        create(ref, data) { writes.push({ ref, data, op: "create" }); },
      };
      const result = await work(tx);
      for (const w of writes) {
        if (w.op === "create" && records.has(w.ref.path)) throw new Error("ALREADY_EXISTS");
        if (w.op === "update" && !records.has(w.ref.path)) throw new Error("NOT_FOUND");
      }
      for (const w of writes) {
        records.set(w.ref.path, w.op === "update" ? { ...records.get(w.ref.path), ...copy(w.data) } : copy(w.data));
      }
      return result;
    };
    const result = queue.then(run);
    queue = result.catch(() => {});
    return result;
  },
};

let response = { status: 200, body: {} };
const mockFetch = async () => ({ ok: response.status === 200, json: async () => response.body });
const walletModule = { exports: {} };
const walletSource = fs.readFileSync("lib/server/coinWallet.ts", "utf8");
const walletJs = ts.transpileModule(walletSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInNewContext(walletJs, {
  module: walletModule,
  exports: walletModule.exports,
  require(id) {
    if (id === "./firebaseAdmin") {
      return { HttpError: class HttpError extends Error {
        constructor(status, message) { super(message); this.status = status; }
      } };
    }
    throw new Error("Unexpected wallet dependency " + id);
  },
});
class MockHttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const platinumPool = loadTs("lib/server/platinumPool.ts", {
  "firebase-admin/firestore": { FieldValue },
  "./firebaseAdmin": { HttpError: MockHttpError },
});
const earningsConfig = require("./ts-loader.cjs").loadTs("lib/earningsConfig.ts", {}, {});
const obaServer = loadTs("lib/server/oba.ts");
const obaLib = loadTs("lib/oba.ts");
const adsConfig = loadTs("lib/adsConfig.ts", { "./utils": { GENRES: [] } }); // ad_funding: scripts/test-in-house-ads.cjs
const moduleObject = { exports: {} };
const source = fs.readFileSync("lib/server/settlePaystackCharge.ts", "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const context = vm.createContext({
  module: moduleObject,
  exports: moduleObject.exports,
  process: { env: { PAYSTACK_SECRET_KEY: "test-only-secret" } },
  require(id) {
    if (id === "server-only") return {};
    if (id === "@/lib/server/firebaseAdmin") return { adminDb: () => db };
    if (id === "@/lib/server/coinWallet") return walletModule.exports;
    if (id === "@/lib/server/platinumPool") return platinumPool;
    if (id === "@/lib/catalog") return catalog;
    if (id === "@/lib/earningsConfig") return earningsConfig;
    if (id === "@/lib/server/oba") return obaServer;
    if (id === "@/lib/oba") return obaLib;
    if (id === "@/lib/adsConfig") return adsConfig;
    if (id === "@/lib/server/adCampaigns") return { readCampaignForFunding: async () => null, addFundingInTx: () => { throw new Error("no ad funding in this test"); } };
    throw new Error("Unexpected dependency " + id);
  },
  AbortSignal,
  Date,
  fetch: mockFetch,
  console,
  encodeURIComponent,
});
vm.runInContext(js, context);
const { settlePaystackReference, SettlementError } = moduleObject.exports;

function verified(type, attrs, amount) {
  response = { status: 200, body: { data: { status: "success", amount, currency: "NGN", metadata: { uid: "buyer", type, ...attrs } } } };
}
async function rejectsWithStatus(fn, status) {
  let caught;
  try { await fn(); } catch (error) { caught = error; }
  assert.ok(caught instanceof SettlementError, "Expected a SettlementError");
  assert.equal(caught.status, status);
}

async function main() {
  verified("coin_purchase", { packId: "starter" }, 30000);
  const first = await settlePaystackReference("buyer", "payment-coins-0001");
  assert.equal(first.success, true);
  assert.equal(records.get("users/buyer").coins, 75);
  assert.equal(records.get("users/buyer").paidCoins, 50);
  assert.equal(records.get("users/buyer").bonusCoins, 25);
  const duplicate = await settlePaystackReference("buyer", "payment-coins-0001");
  assert.equal(duplicate.alreadySettled, true);
  assert.equal(records.get("users/buyer").coins, 75, "Idempotent retry must not credit more coins");
  assert.equal([...records.keys()].filter(x => x.includes("transactions/")).length, 1);

  verified("coin_purchase", { packId: "starter" }, 100);
  await rejectsWithStatus(() => settlePaystackReference("buyer", "payment-underpaid-0001"), 400);
  assert.ok(!records.has("paystackCharges/payment-underpaid-0001"));

  verified("coin_purchase", { packId: "starter", uid: "other" }, 30000);
  await rejectsWithStatus(() => settlePaystackReference("buyer", "payment-otheruser-0001"), 403);
  assert.equal(records.get("users/other").coins, 4);

  verified("platinum_subscription", { tier: "monthly" }, 150000);
  await settlePaystackReference("buyer", "payment-platinum-0001");
  assert.ok(records.get("users/buyer").isPlatinum);
  assert.ok(new Date(records.get("users/buyer").platinumUntil) > new Date("2026-11-12T00:00:00Z"));
  // The fee is recognised across the calendar months the membership covers, in exact kobo,
  // so it funds creators for the months it actually pays for.
  const slices = [...records.entries()].filter(([k]) => k.startsWith("platinumRevenue/ps_payment-platinum-0001_"));
  assert.ok(slices.length >= 1 && slices.length <= 2, "a one-month window spans one or two calendar months");
  assert.equal(slices.reduce((sum, [, v]) => sum + v.amountKobo, 0), 150000, "recognised slices sum to the plan price");
  assert.ok(slices.every(([, v]) => v.uid === "buyer" && v.source === "paystack" && v.sourceRef === "payment-platinum-0001"));
  const platinumLedger = [...records.entries()].find(([k, v]) => k.includes("/transactions/") && v.paystackRef === "payment-platinum-0001")[1];
  assert.ok(platinumLedger.platinumWindowStart && platinumLedger.platinumWindowEnd);

  verified("verification", { tier: "white" }, 250000);
  await settlePaystackReference("buyer", "payment-badge-0001");
  assert.equal(records.get("users/buyer").isVerified, true);

  verified("coin_purchase", { packId: "starter" }, 30000);
  const concurrent = await Promise.all([
    settlePaystackReference("buyer", "payment-race-0001"),
    settlePaystackReference("buyer", "payment-race-0001"),
  ]);
  assert.equal(concurrent.filter(x => x.alreadySettled).length, 1);
  assert.equal(records.get("users/buyer").coins, 130);

  response = { status: 503, body: {} };
  await rejectsWithStatus(() => settlePaystackReference("buyer", "payment-network-0001"), 502);

  response = { status: 200, body: { data: { status: "pending" } } };
  await rejectsWithStatus(() => settlePaystackReference("buyer", "payment-pending-0001"), 402);

  console.log("Paystack settlement: verified amount, ownership, products, idempotency, concurrent retry and temporary failure tests passed.");
}
main().catch(e => { console.error(e); process.exitCode = 1; });

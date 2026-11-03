"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const { createHmac } = require("node:crypto");

const source = fs.readFileSync("app/api/paystack/webhook/route.ts", "utf8");
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const moduleObject = { exports: {} };
const invocations = [];
let settlementError;
class MockSettlementError extends Error { constructor(status, message) { super(message); this.status = status; } }
let settlementOutcome = { success: true };
const firestoreDocs = new Map();
const makeRef = path => ({ path });
const firestore = {
  collection(name) {
    return { doc(id) { return makeRef(name + "/" + id); } };
  },
  async runTransaction(callback) {
    const tx = {
      async get(ref) {
        const value = firestoreDocs.get(ref.path);
        return { exists: value !== undefined, data: () => value };
      },
      create(ref, value) {
        if (firestoreDocs.has(ref.path)) throw new Error("already exists");
        firestoreDocs.set(ref.path, value);
      },
      set(ref, value, options = {}) {
        firestoreDocs.set(ref.path, options.merge
          ? { ...(firestoreDocs.get(ref.path) ?? {}), ...value }
          : value);
      },
      update(ref, value) {
        firestoreDocs.set(ref.path, { ...(firestoreDocs.get(ref.path) ?? {}), ...value });
      },
    };
    return callback(tx);
  },
};
const context = vm.createContext({
  module: moduleObject, exports: moduleObject.exports,
  require(id) {
    if (id === "crypto") return require("node:crypto");
    if (id === "next/server") return { NextResponse: { json: (body, options = {}) =>
      new Response(JSON.stringify(body), { status: options.status ?? 200, headers: { "Content-Type": "application/json" } }) } };
    if (id === "@/lib/server/firebaseAdmin") return { adminDb: () => firestore };
    if (id === "@/lib/server/payoutHelpers") return { deriveRunStatus: () => ({}), notifyUser: async () => {} };
    if (id === "@/lib/earningsConfig") return { formatNGN: n => n, periodLabel: x => x };
    if (id === "@/lib/server/settlePaystackCharge") return {
      SettlementError: MockSettlementError,
      async settlePaystackReference(uid, reference) {
        invocations.push({ uid, reference });
        if (settlementError != null) {
          const error = new MockSettlementError(settlementError, "Mock settlement failure");
          throw error;
        }
        return settlementOutcome;
      },
    };
    throw new Error("Unexpected dependency: " + id);
  },
  process: { env: { PAYSTACK_SECRET_KEY: "paystack-webhook-test-key" } },
  Response, Buffer, console, Date
});
vm.runInContext(code, context);
const { POST } = moduleObject.exports;
function signed(event, tamper = false) {
  const raw = JSON.stringify(event);
  const signature = createHmac("sha512", "paystack-webhook-test-key").update(raw).digest("hex");
  return new Request("https://example.test/api/paystack/webhook", {
    method: "POST", body: raw, headers: {
      "Content-Type": "application/json",
      "x-paystack-signature": tamper ? "invalid-signature" : signature
    }
  });
}
async function main() {
  const event = { event: "charge.success", data: { reference: "ileotaku_payment_123", metadata: { uid: "buyer" } } };
  const invalid = await POST(signed(event, true));
  assert.equal(invalid.status, 401, "Invalid HMAC must not settle a charge");
  assert.equal(invocations.length, 0);

  const successful = await POST(signed(event));
  assert.equal(successful.status, 200);
  assert.equal((await successful.json()).settled, true);
  assert.equal(invocations[0]?.uid, "buyer");
  assert.equal(invocations[0]?.reference, "ileotaku_payment_123");

  settlementOutcome = { success: true, alreadySettled: true };
  const replay = await POST(signed(event));
  assert.equal((await replay.json()).alreadySettled, true);

  settlementError = 402;
  assert.equal((await POST(signed(event))).status, 503, "Verification lag must trigger Paystack retry");
  settlementError = 502;
  assert.equal((await POST(signed(event))).status, 503, "Paystack outage must trigger retry");
  settlementError = 400;
  assert.equal((await POST(signed(event))).status, 200, "Permanently invalid charge should be ignored");
  settlementError = undefined;

  const notOurs = await POST(signed({ event: "charge.success", data: { reference: "unrelated_charge", metadata: {} } }));
  assert.equal((await notOurs.json()).ignored, true);
  assert.equal(invocations.length, 5, "Unrelated charges must not enter settlement");

  firestoreDocs.set("paystackCharges/refund_charge_123", { uid: "buyer", kind: "coins" });
  firestoreDocs.set("users/buyer", { coins: 100, paidCoins: 80, bonusCoins: 20 });
  const pendingRefund = {
    event: "refund.pending",
    data: { transaction_reference: "refund_charge_123", refund_reference: null, amount: "30000", currency: "NGN" }
  };
  const pendingResponse = await POST(signed(pendingRefund));
  assert.equal(pendingResponse.status, 200);
  assert.equal(firestoreDocs.get("users/buyer").coinWalletReviewRequired, undefined,
    "A pending refund must not be treated as a completed refund");

  const processedRefund = {
    event: "refund.processed",
    data: { transaction_reference: "refund_charge_123", refund_reference: "refund_abc123", amount: "30000", currency: "NGN" }
  };
  const processedResponse = await POST(signed(processedRefund));
  assert.equal((await processedResponse.json()).refund, "recorded");
  assert.equal(firestoreDocs.get("users/buyer").coinWalletReviewRequired, true,
    "A processed coin refund must lock further coin spending pending reconciliation");
  const eventCount = [...firestoreDocs.keys()].filter(key => key.startsWith("paystackRefundEvents/")).length;
  const replayedRefund = await POST(signed(processedRefund));
  assert.equal((await replayedRefund.json()).refund, "duplicate");
  assert.equal([...firestoreDocs.keys()].filter(key => key.startsWith("paystackRefundEvents/")).length, eventCount,
    "Replayed refund events must not create duplicate refund records");

  console.log("Paystack signed webhook: charge settlement, HMAC, retries, refund lifecycle, review lock and refund idempotency tests passed.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });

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
const refundInvocations = [];
const disputeInvocations = [];
let settlementError;
class MockSettlementError extends Error { constructor(status, message) { super(message); this.status = status; } }
let settlementOutcome = { success: true };
let verifiedMetadata = { uid: "recovered-buyer" };
const context = vm.createContext({
  module: moduleObject, exports: moduleObject.exports,
  require(id) {
    if (id === "crypto") return require("node:crypto");
    if (id === "next/server") return { NextResponse: { json: (body, options = {}) =>
      new Response(JSON.stringify(body), { status: options.status ?? 200, headers: { "Content-Type": "application/json" } }) } };
    if (id === "@/lib/server/firebaseAdmin") return { adminDb: () => { throw new Error("Payout DB should not be called for charge events."); } };
    if (id === "@/lib/server/payoutHelpers") return { deriveLegacyRunStatus: () => ({}), notifyUser: async () => {} };
    if (id === "@/lib/server/payoutRuns") return { applyTransferOutcome: async () => { throw new Error("Transfer handling should not run for charge events."); } };
    if (id === "@/lib/earningsConfig") return { formatNGN: n => n, formatKobo: n => n, periodLabel: x => x };
    if (id === "@/lib/server/handlePaystackRefund") return {
      async handlePaystackRefundEvent(event) {
        refundInvocations.push(event);
        return { recorded: true, matched: true, reviewRequired: event.status === "processed" };
      },
    };
    if (id === "@/lib/server/handlePaystackDispute") return {
      async handlePaystackDisputeEvent(event) {
        disputeInvocations.push(event);
        return { recorded: true, matched: true, state: event.kind === "charge.dispute.resolve" ? "lost" : "open" };
      },
    };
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
    if (id === "@/lib/server/antiCheat") return { async recordSignal() { return "none"; } };
    throw new Error("Unexpected dependency: " + id);
  },
  process: { env: { PAYSTACK_SECRET_KEY: "paystack-webhook-test-key" } },
  Response, Buffer, console, Date, AbortSignal,
  async fetch() { return new Response(JSON.stringify({ data: { status: "success", metadata: verifiedMetadata } }), { status: 200 }); }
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

  const missingUid = await POST(signed({ event: "charge.success", data: { reference: "ileotaku_missing_uid", metadata: {} } }));
  assert.equal(missingUid.status, 200, "Missing webhook UID should recover from Paystack verify");
  assert.equal(invocations.at(-1)?.uid, "recovered-buyer");

  verifiedMetadata = {};
  const unrecoverable = await POST(signed({ event: "charge.success", data: { reference: "unrelated_charge", metadata: {} } }));
  assert.equal(unrecoverable.status, 503, "Successful charge without verified buyer UID must remain retryable");
  assert.equal((await unrecoverable.json()).reconciliationRequired, true);
  assert.equal(invocations.length, 6, "Unrecoverable charges must not enter settlement");

  const refund = await POST(signed({
    event: "refund.processed",
    data: { id: 99, transaction_reference: "ileotaku_payment_123", amount: "30000", currency: "NGN" },
  }));
  assert.equal(refund.status, 200);
  const refundBody = await refund.json();
  assert.equal(refundBody.refundRecorded, true);
  assert.equal(refundBody.matchedCoinPurchase, true);
  assert.equal(refundBody.reviewRequired, true);
  assert.equal(refundInvocations.length, 1);
  assert.equal(refundInvocations[0].transaction_reference, "ileotaku_payment_123");

  // Card disputes route to the dispute handler with the charge reference from data.transaction.
  const dispute = await POST(signed({
    event: "charge.dispute.create",
    data: { id: 358950, refund_amount: 5800, currency: "NGN", status: "awaiting-merchant-feedback", resolution: null,
      transaction: { reference: "ileotaku_payment_123" }, dueAt: "2026-12-20T18:00:00.000Z", category: "chargeback" },
  }));
  assert.equal(dispute.status, 200);
  assert.equal((await dispute.json()).state, "open");
  assert.equal(disputeInvocations.length, 1);
  assert.equal(disputeInvocations[0].kind, "charge.dispute.create");
  assert.equal(disputeInvocations[0].transaction_reference, "ileotaku_payment_123");
  assert.equal(disputeInvocations[0].refund_amount, 5800);
  assert.equal(disputeInvocations[0].dueAt, "2026-12-20T18:00:00.000Z");
  assert.equal(invocations.length, 6, "a dispute never settles (credits) anything");
  assert.equal((await POST(signed({ event: "charge.dispute.create", data: { id: 1 } }, true))).status, 401, "unsigned disputes are rejected");

  console.log("Paystack signed webhook: charge settlement, HMAC, retries, refund and dispute routing and idempotency contracts passed.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });

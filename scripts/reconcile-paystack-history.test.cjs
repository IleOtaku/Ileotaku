"use strict";
const assert = require("node:assert/strict");
const { parseCsv, reconcile, writeCsv } = require("./reconcile-paystack-history.cjs");

const parsed = parseCsv([
  "reference,status,amount,currency,metadata",
  'ref-001,success,300,NGN,"{""uid"":""buyer-1"",""type"":""coin_purchase"",""packId"":""pack-50""}"',
  'ref-002,success,300,NGN,"{""uid"":""buyer-2"",""type"":""coin_purchase"",""packId"":""pack-50"",""test"":true}"',
].join("\n"));
assert.equal(parsed.length, 2);
assert.equal(parsed[0].reference, "ref-001");

const report = reconcile(parsed, {
  charges: [
    { reference: "ref-001", uid: "buyer-1", kind: "coins", amountNGN: 300 },
    { reference: "ref-002", uid: "buyer-2", kind: "coins", amountNGN: 300 },
  ],
  transactions: [
    { paystackRef: "ref-001", userId: "buyer-1", type: "purchase", category: "coins" },
    { paystackRef: "ref-002", userId: "buyer-2", type: "purchase", category: "coins" },
  ],
});
assert.equal(report[0].result, "MATCHED_VERIFIED");
assert.equal(report[1].result, "EXCLUDE_TEST");

const mismatchedUid = reconcile(parsed.slice(0, 1), {
  charges: [{ reference: "ref-001", uid: "different-user", kind: "coins", amountNGN: 300 }],
  transactions: [{ paystackRef: "ref-001", userId: "buyer-1", type: "purchase", category: "coins" }],
});
assert.equal(mismatchedUid[0].result, "MANUAL_REVIEW");
assert.match(mismatchedUid[0].notes, /Buyer UID differs/);

const missingLedger = reconcile(parsed.slice(0, 1), {
  charges: [], transactions: [],
});
assert.equal(missingLedger[0].result, "MANUAL_REVIEW");
assert.match(missingLedger[0].notes, /No paystackCharges/);
assert.match(missingLedger[0].notes, /No coin purchase ledger/);

const ledgerOnly = reconcile([], {
  charges: [], transactions: [
    { paystackRef: "missing-ref", userId: "buyer-3", type: "purchase", category: "coins" },
  ],
});
assert.equal(ledgerOnly[0].result, "LEDGER_WITHOUT_EXPORT");

const wrongAmount = reconcile([{
  reference: "ref-001", status: "success", amount: "350", currency: "NGN",
  metadata: JSON.stringify({ uid: "buyer-1", type: "coin_purchase", packId: "pack-50" }),
}], {
  charges: [{ reference: "ref-001", uid: "buyer-1", kind: "coins", amountNGN: 300 }],
  transactions: [{ paystackRef: "ref-001", userId: "buyer-1", type: "purchase", category: "coins" }],
});
assert.equal(wrongAmount[0].result, "MANUAL_REVIEW");
assert.match(wrongAmount[0].notes, /amount does not equal catalogue/);

const duplicate = reconcile([parsed[0], parsed[0]], {
  charges: [{ reference: "ref-001", uid: "buyer-1", kind: "coins", amountNGN: 300 }],
  transactions: [{ paystackRef: "ref-001", userId: "buyer-1", type: "purchase", category: "coins" }],
});
assert.equal(duplicate[1].result, "MANUAL_REVIEW");
assert.match(duplicate[1].notes, /Duplicate reference/);


const feeInclusive = reconcile([{
  reference: "ref-fee-01", status: "success", amount: "309", currency: "NGN",
  requested_amount: "30000", fees: "900",
  metadata: JSON.stringify({ uid: "buyer-fee", type: "coin_purchase", packId: "pack-50" }),
}], {
  charges: [{ reference: "ref-fee-01", uid: "buyer-fee", kind: "coins", amountNGN: 300 }],
  transactions: [{ paystackRef: "ref-fee-01", userId: "buyer-fee", type: "purchase", category: "coins" }],
});
assert.equal(feeInclusive[0].result, "MATCHED_VERIFIED", "processing fees are separate from the catalogue amount");

const badFeeTotal = reconcile([{
  reference: "ref-fee-02", status: "success", amount: "310", currency: "NGN",
  requested_amount: "30000", fees: "900",
  metadata: JSON.stringify({ uid: "buyer-fee", type: "coin_purchase", packId: "pack-50" }),
}], {
  charges: [{ reference: "ref-fee-02", uid: "buyer-fee", kind: "coins", amountNGN: 300 }],
  transactions: [{ paystackRef: "ref-fee-02", userId: "buyer-fee", type: "purchase", category: "coins" }],
});
assert.equal(badFeeTotal[0].result, "MANUAL_REVIEW");
assert.match(badFeeTotal[0].notes, /does not equal requested amount plus/);


const refunded = reconcile([parsed[0]], {
  charges: [{
    reference: "ref-001", uid: "buyer-1", kind: "coins", amountNGN: 300,
    refundStatus: "processed", refundReviewRequired: true,
  }],
  transactions: [{ paystackRef: "ref-001", userId: "buyer-1", type: "purchase", category: "coins" }],
  refunds: [{
    transactionReference: "ref-001", status: "processed", amountKobo: 30000, currency: "NGN",
  }],
});
assert.equal(refunded[0].result, "MANUAL_REVIEW");
assert.match(refunded[0].notes, /refund/i);


const manuallyCredited = reconcile([parsed[0]], {
  charges: [], transactions: [],
  manualCredits: [{
    reference: "ref-001", uid: "buyer-1", creditedCoins: 50,
    creditedAt: "2026-11-04T12:00:00.000Z", note: "Admin manually credited after Paystack confirmation",
  }],
});
assert.equal(manuallyCredited[0].result, "MANUAL_CREDIT_ALREADY_APPLIED");
assert.match(manuallyCredited[0].notes, /do not credit again/);

assert.match(writeCsv(report), /MATCHED_VERIFIED/);
console.log("Historical Paystack reconciliation tests passed.");

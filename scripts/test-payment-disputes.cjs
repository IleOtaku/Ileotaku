"use strict";
// Earnings safety: the 31-day hold, card disputes (freeze coins, keep disputed money out of the
// Platinum pool, alert finance admins, release on a win, wait for a person on a loss), manual
// reconciliation of disputes and refunds, and the per-entry breakdown creators see.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");
const read = (p) => fs.readFileSync(p, "utf8");

/* ------------------------------------------------------------- the hold */
const config = loadTs("lib/earningsConfig.ts");
assert.equal(config.EARNINGS_HOLD_DAYS, 31, "earnings are held 31 days");
assert.equal(config.EARNINGS_HOLD_MS, 31 * 86_400_000);
assert.doesNotMatch(read("components/creator/PayoutTab.tsx"), /holdDays \?\? 30/, "no hard-coded 30-day copy");

/* ---------------------------------------------------- per-entry breakdown */
const { entryBreakdown } = loadTs("lib/earningsBreakdown.ts");
const coin = entryBreakdown({ type: "chapter_unlock", amountKobo: 2800, refs: { paidKobo: 5000, netKobo: 4000, shareBps: 7000 } });
assert.equal(coin.kind, "coins");
assert.equal(coin.costsKobo, 1000, "VAT and card fees");
assert.equal(coin.sharePercent, 70);
assert.equal(coin.platformKobo, 1200, "net minus the creator's share");
assert.equal(coin.creatorKobo + coin.platformKobo + coin.costsKobo, coin.paidKobo, "adds up to what the buyer paid");
const credit = entryBreakdown({ type: "platinum_credit", amountKobo: 1830, refs: { credits: 5, perCreditKobo: 366, allowance: 300, shareBps: 6000 } });
assert.equal(credit.kind, "credits");
assert.equal(credit.credits * credit.perCreditKobo, credit.creatorKobo);
assert.equal(entryBreakdown({ type: "chapter_unlock", amountKobo: 2800, refs: { coinsSpent: 10 } }), null, "older entries show the amount only");
assert.equal(entryBreakdown({ type: "chapter_unlock", amountKobo: 2800, refs: { paidKobo: 100, netKobo: 200, shareBps: 7000 } }), null, "nonsense refused");
assert.equal(entryBreakdown({ type: "payout", amountKobo: -5000, refs: { paidKobo: 1, netKobo: 1, shareBps: 1 } }), null);
const ledgerMath = loadTs("lib/server/ledgerMath.ts");
assert.equal(JSON.stringify(ledgerMath.coinBreakdownRefs({ costBasisSpentNGN: 50, netBasisSpentNGN: 40.004 }, 7000)),
  JSON.stringify({ paidKobo: 5000, netKobo: 4000, shareBps: 7000 }));
// Every coin-funded earning records its breakdown, with the same share it was paid at.
for (const [file, share] of [
  ["app/api/chapters/unlock/route.ts", "chapterUnlock"], ["app/api/tip-creator/route.ts", "tip"], ["app/api/gifts/send/route.ts", "gift"],
  ["app/api/coins/store/route.ts", "stickerSale"], ["app/api/packs/buy/route.ts", "flairPackSale"],
]) assert.match(read(file), new RegExp(`coinBreakdownRefs\\(\\w+, CREATOR_SHARE_BPS\\.${share}\\)`), file);
assert.match(read("app/api/chapters/unlock/route.ts"), /perCreditKobo: creditRateKobo\(memberNet, credits\.allowance\)/);

/* --------------------------------------------------------- wiring checks */
assert.match(read("app/api/paystack/webhook/route.ts"), /kind\?\.startsWith\("charge\.dispute\."\)/);
assert.match(read("lib/server/platinumPool.ts"), /dispute === "open" \|\| dispute === "lost"/, "disputed payments never fund the pool");

/* ------------------------------------------------------ dispute handler */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
function harness(initial, extraGlobals = {}) {
  const fake = createFakeFirestore(initial);
  const firebaseAdmin = {
    HttpError,
    adminDb: () => fake.db,
    async authenticate(request, minRole = "user") {
      const uid = (request.headers.get("authorization") || "").replace(/^Bearer /, "");
      if (!uid) throw new HttpError(401, "Please sign in again.");
      const p = (await fake.db.collection("users").doc(uid).get()).data() ?? {};
      const isSuper = p.isAdmin === true && (p.adminType === undefined || p.adminType === "super");
      const isAccountant = p.isAdmin === true && p.adminType === "accountant";
      if (minRole === "super" && !isSuper) throw new HttpError(403, "Only a Super Admin can do this.");
      if (minRole === "accountant" && !isSuper && !isAccountant) throw new HttpError(403, "Finance access required.");
      return { uid, profile: p, isSuperAdmin: isSuper, isAccountant };
    },
    async handle(fn) {
      try { return await fn(); } catch (e) {
        if (e instanceof HttpError) return Response.json({ success: false, message: e.message }, { status: e.status });
        throw e;
      }
    },
  };
  const mocks = {
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "firebase-admin/firestore": { FieldValue },
    "@/types": { NotificationType: { PAYMENT_ISSUE: "PAYMENT_ISSUE" } },
  };
  const globals = { Response, Request, ...extraGlobals };
  const disputes = loadTs("lib/server/handlePaystackDispute.ts", mocks, globals);
  const issues = loadTs("app/api/admin/payment-issues/route.ts", mocks, globals);
  const call = async (method, body, auth) => {
    const res = await issues[method](new Request("https://t.local/api/admin/payment-issues", {
      method, headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
      ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
    }));
    return { status: res.status, body: await res.json() };
  };
  return { fake, dispute: disputes.handlePaystackDisputeEvent, state: disputes.disputeState, call };
}

(async () => {
  const h = harness({
    "users/buyer": { displayName: "Buyer", handle: "buyer" },
    "users/boss": { displayName: "Boss", isAdmin: true, adminType: "super" },
    "users/acct": { displayName: "Acct", isAdmin: true, adminType: "accountant" },
    "users/sub": { displayName: "Sub", isAdmin: true, adminType: "sub" },
    "paystackCharges/coins_ref_1": { kind: "coins", uid: "buyer", amountKobo: 150000 },
    "paystackCharges/coins_ref_2": { kind: "coins", uid: "buyer", amountKobo: 350000 },
    "paystackCharges/plat_ref_1": { kind: "platinum", uid: "buyer", amountKobo: 200000 },
  });
  assert.equal(h.state("charge.dispute.resolve", "declined"), "won");
  assert.equal(h.state("charge.dispute.resolve", "merchant-accepted"), "lost");
  assert.equal(h.state("charge.success", null), null);

  // Junk is ignored.
  assert.equal((await h.dispute({ kind: "charge.dispute.create", id: 1, refund_amount: 100, currency: "USD", transaction_reference: "coins_ref_1" })).recorded, false);
  assert.equal((await h.dispute({ kind: "charge.dispute.create", refund_amount: 100, currency: "NGN", transaction_reference: "coins_ref_1" })).recorded, false, "needs an id");

  // Opened: coins frozen, charge flagged, finance admins (not sub-admins) told, with the deadline.
  let r = await h.dispute({ kind: "charge.dispute.create", id: 501, refund_amount: 150000, currency: "NGN", transaction_reference: "coins_ref_1", dueAt: "2026-12-20T18:00:00.000Z", status: "awaiting-merchant-feedback" });
  assert.equal(r.recorded, true);
  assert.equal(r.state, "open");
  let control = h.fake.get("coinWalletControls/buyer");
  assert.equal(control.coinRefundHold, true, "coins frozen while the dispute is open");
  assert.equal(control.coinRefundHoldCount, 1);
  assert.equal(h.fake.get("paystackCharges/coins_ref_1").disputeStatus, "open");
  assert.equal(h.fake.get("paystackDisputes/501").state, "open");
  assert.equal(h.fake.paths("users/boss/notifications/").length, 1);
  assert.equal(h.fake.paths("users/acct/notifications/").length, 1);
  assert.equal(h.fake.paths("users/sub/notifications/").length, 0, "only finance admins");
  assert.match(h.fake.get(h.fake.paths("users/boss/notifications/")[0]).body, /before/, "mentions the deadline");
  // Paystack retries the same event: nothing doubles.
  await h.dispute({ kind: "charge.dispute.create", id: 501, refund_amount: 150000, currency: "NGN", transaction_reference: "coins_ref_1" });
  assert.equal(h.fake.get("coinWalletControls/buyer").coinRefundHoldCount, 1, "idempotent");
  assert.equal(h.fake.paths("users/boss/notifications/").length, 1);
  // A reminder alerts again but doesn't re-freeze.
  await h.dispute({ kind: "charge.dispute.remind", id: 501, refund_amount: 150000, currency: "NGN", transaction_reference: "coins_ref_1" });
  assert.equal(h.fake.get("coinWalletControls/buyer").coinRefundHoldCount, 1);
  assert.equal(h.fake.paths("users/boss/notifications/").length, 2);

  // Can't reconcile an open dispute; the queue shows it with its deadline.
  let q = await h.call("GET", null, "acct");
  assert.equal(q.status, 200);
  assert.equal(q.body.issues.length, 1);
  assert.equal(q.body.issues[0].dueAt, "2026-12-20T18:00:00.000Z");
  assert.equal(q.body.issues[0].buyer.coinsFrozen, true);
  assert.equal((await h.call("GET", null, "sub")).status, 403, "finance only");
  assert.equal((await h.call("POST", { action: "reconcile", kind: "dispute", id: "501", note: "x" }, "boss")).status, 409, "still open");

  // Won: the freeze from this dispute lifts.
  r = await h.dispute({ kind: "charge.dispute.resolve", id: 501, refund_amount: 150000, currency: "NGN", transaction_reference: "coins_ref_1", resolution: "declined" });
  assert.equal(r.state, "won");
  control = h.fake.get("coinWalletControls/buyer");
  assert.equal(control.coinRefundHoldCount, 0);
  assert.equal(control.coinRefundHold, false, "coins usable again");
  // Resolved is final: a late "create" replay doesn't re-freeze.
  await h.dispute({ kind: "charge.dispute.create", id: 501, refund_amount: 150000, currency: "NGN", transaction_reference: "coins_ref_1" });
  assert.equal(h.fake.get("coinWalletControls/buyer").coinRefundHold, false);
  assert.equal(h.fake.get("paystackDisputes/501").state, "won");

  // Lost: stays frozen and waits for a person.
  await h.dispute({ kind: "charge.dispute.create", id: 502, refund_amount: 350000, currency: "NGN", transaction_reference: "coins_ref_2" });
  r = await h.dispute({ kind: "charge.dispute.resolve", id: 502, refund_amount: 350000, currency: "NGN", transaction_reference: "coins_ref_2", resolution: "merchant-accepted" });
  assert.equal(r.state, "lost");
  control = h.fake.get("coinWalletControls/buyer");
  assert.equal(control.coinRefundHold, true);
  assert.equal(control.coinRefundReviewRequired, true);
  assert.equal(h.fake.get("paystackCharges/coins_ref_2").refundReviewRequired, true);
  // A lost Platinum dispute also flags the membership for review (and the pool skips it).
  await h.dispute({ kind: "charge.dispute.resolve", id: 503, refund_amount: 200000, currency: "NGN", transaction_reference: "plat_ref_1", resolution: "merchant-accepted" });
  assert.equal(h.fake.get("paystackCharges/plat_ref_1").entitlementReviewRequired, true);
  assert.equal(h.fake.get("paystackCharges/plat_ref_1").disputeStatus, "lost");

  // Reconciling: super admin only, with a note; coins unlock only when nothing else is outstanding.
  q = await h.call("GET", null, "boss");
  assert.equal(q.body.issues.filter((i) => i.needsReconciling).length, 2);
  assert.equal((await h.call("POST", { action: "reconcile", kind: "dispute", id: "502", note: "done" }, "acct")).status, 403, "accountants can't");
  assert.equal((await h.call("POST", { action: "reconcile", kind: "dispute", id: "502" }, "boss")).status, 400, "note required");
  r = await h.call("POST", { action: "reconcile", kind: "dispute", id: "502", note: "Removed 700 unspent coins; clawed back ₦1,960 (adjustment 7)" }, "boss");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.coinsUnfrozen, false, "the Platinum dispute is still outstanding");
  assert.equal(h.fake.get("coinWalletControls/buyer").coinRefundHold, true);
  r = await h.call("POST", { action: "reconcile", kind: "dispute", id: "503", note: "Platinum revoked" }, "boss");
  assert.equal(r.body.coinsUnfrozen, true);
  control = h.fake.get("coinWalletControls/buyer");
  assert.equal(control.coinRefundHold, false);
  assert.equal(control.coinRefundReviewRequired, false);
  assert.equal(control.coinRefundHoldCount, 0);
  assert.equal((await h.call("POST", { action: "reconcile", kind: "dispute", id: "502", note: "again" }, "boss")).status, 409, "once");
  assert.equal(h.fake.paths("paymentIssueAudit/").length, 2, "audited");
  assert.equal((await h.call("GET", null, "boss")).body.issues.length, 0, "queue empty");

  // Processed refunds go through the same queue.
  h.fake.put("paystackRefunds/rf1", { transactionReference: "coins_ref_1", status: "processed", amountKobo: 50000, uid: "buyer", holdApplied: true, reconciliationRequired: true, chargeKind: "coins" });
  h.fake.put("coinWalletControls/buyer", { coinRefundHoldCount: 1, coinRefundHold: true, coinRefundReviewRequired: true });
  q = await h.call("GET", null, "acct");
  assert.equal(q.body.issues.length, 1);
  assert.equal(q.body.issues[0].kind, "refund");
  r = await h.call("POST", { action: "reconcile", kind: "refund", id: "rf1", note: "Removed the refunded coins" }, "boss");
  assert.equal(r.body.coinsUnfrozen, true);
  assert.equal(h.fake.get("paystackRefunds/rf1").reconciliationRequired, false);

  // Refunds still in progress at Paystack are listed for information, not to reconcile.
  h.fake.put("paystackRefunds/rf2", { transactionReference: "coins_ref_2", status: "pending", amountKobo: 30000, uid: "buyer", holdApplied: true, chargeKind: "coins" });
  q = await h.call("GET", null, "acct");
  assert.equal(q.body.issues.length, 1);
  assert.equal(q.body.issues[0].needsReconciling, false, "pending refund is shown but not reconcilable yet");

  // "Check Paystack": a refund whose webhook never arrived is pulled from Paystack's refund list.
  const paystackCalls = [];
  const fakeFetch = async (url, init) => {
    paystackCalls.push({ url: String(url), auth: init?.headers?.Authorization });
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (String(url).startsWith("https://api.paystack.co/refund?")) {
      return json({ status: true, data: [
        { id: 9001, status: "processed", amount: 30457, currency: "NGN", transaction: 555, refund_reference: null },
        { id: 9002, status: "processed", amount: 500, currency: "NGN", transaction: { id: 556, reference: "never_seen_ref" } },
      ] });
    }
    if (String(url) === "https://api.paystack.co/transaction/555") return json({ status: true, data: { reference: "coins_ref_3" } });
    return new Response("{}", { status: 404 });
  };
  const s = harness({
    "users/buyer": { displayName: "Buyer", handle: "buyer" },
    "users/acct": { displayName: "Acct", isAdmin: true, adminType: "accountant" },
    "users/sub": { displayName: "Sub", isAdmin: true, adminType: "sub" },
    "paystackCharges/coins_ref_3": { kind: "coins", uid: "buyer", amountKobo: 30457 },
  }, { fetch: fakeFetch, process: { env: { PAYSTACK_SECRET_KEY: "sk_test_x" } } });
  assert.equal((await s.call("POST", { action: "sync" }, "sub")).status, 403, "sync needs finance access");
  r = await s.call("POST", { action: "sync" }, "acct");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.checked, 2);
  assert.equal(r.body.unmatched, 0);
  assert.ok(paystackCalls.every((c) => c.auth === "Bearer sk_test_x"));
  q = await s.call("GET", null, "acct");
  assert.equal(q.body.issues.length, 2, "both processed refunds are queued, including one with no charge on record");
  const synced = q.body.issues.find((i) => i.reference === "coins_ref_3");
  assert.equal(synced.needsReconciling, true);
  assert.equal(synced.uid, "buyer");
  assert.equal(synced.buyer.coinsFrozen, true, "buyer's coins are frozen until reconciled");
  assert.equal(q.body.issues.find((i) => i.reference === "never_seen_ref").uid, null);
  // Running it again (or the late webhook arriving) never duplicates a refund.
  await s.call("POST", { action: "sync" }, "acct");
  assert.equal(s.fake.paths("paystackRefunds/").length, 2);
  assert.equal(s.fake.get("coinWalletControls/buyer").coinRefundHoldCount, 1);

  // Payments refunded in the Paystack dashboard while webhooks were off can be marked by hand.
  const m = harness({
    "users/buyer": { displayName: "Buyer", handle: "buyer" },
    "users/boss": { displayName: "Boss", isAdmin: true, adminType: "super" },
    "users/acct": { displayName: "Acct", isAdmin: true, adminType: "accountant" },
    "users/buyer/transactions/t1": { userId: "buyer", type: "purchase", serverVerified: true, paystackRef: "nov_ref_1", amountNGN: 300, category: "coins", createdAt: "2026-11-03T12:23:23.000Z" },
    "users/buyer/transactions/t2": { userId: "buyer", type: "purchase", serverVerified: true, paystackRef: "dec_ref_2", amountNGN: 300, category: "coins", createdAt: "2026-12-14T10:00:00.000Z" },
    "users/buyer/transactions/t3": { userId: "buyer", type: "spend", amount: -5, createdAt: "2026-12-14T11:00:00.000Z" },
    "paystackCharges/nov_ref_1": { kind: "coins", uid: "buyer", amountNGN: 300 },
    "paystackRefunds/r-dec": { transactionReference: "dec_ref_2", status: "processed", amountKobo: 30000, reconciliationRequired: false },
  });
  q = await m.call("GET", null, "acct");
  assert.deepEqual(q.body.payments.map((p) => p.reference), ["nov_ref_1"], "refunded and non-purchase rows are left out");
  assert.equal(q.body.payments[0].buyer.displayName, "Buyer");
  assert.equal((await m.call("POST", { action: "mark_refunded", reference: "nov_ref_1", note: "x" }, "acct")).status, 403, "super admin only");
  assert.equal((await m.call("POST", { action: "mark_refunded", reference: "nov_ref_1", note: " " }, "boss")).status, 400, "note required");
  assert.equal((await m.call("POST", { action: "mark_refunded", reference: "missing_ref", note: "x" }, "boss")).status, 404);
  r = await m.call("POST", { action: "mark_refunded", reference: "nov_ref_1", note: "Refunded in Paystack on 5 Nov" }, "boss");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const manual = m.fake.get("paystackRefunds/manual-nov_ref_1");
  assert.equal(manual.status, "processed");
  assert.equal(manual.amountKobo, 30000);
  assert.equal(manual.reconciliationRequired, false, "nothing left to reconcile");
  assert.equal(m.fake.get("paystackCharges/nov_ref_1").refundStatus, "processed");
  assert.equal(m.fake.paths("paymentIssueAudit/").length, 1, "audited");
  assert.equal((await m.call("POST", { action: "mark_refunded", reference: "nov_ref_1", note: "again" }, "boss")).status, 409, "once");
  q = await m.call("GET", null, "acct");
  assert.equal(q.body.payments.length, 0);
  assert.equal(q.body.issues.length, 0, "a hand-marked refund is not a new item to reconcile");

  const noKey = harness({ "users/acct": { displayName: "Acct", isAdmin: true, adminType: "accountant" } }, { fetch: fakeFetch });
  assert.equal((await noKey.call("POST", { action: "sync" }, "acct")).status, 503);

  console.log("Payment disputes, reconciliation, 31-day hold and earnings breakdown tests passed.");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

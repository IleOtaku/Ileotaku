import { createHash, createHmac, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { deriveRunStatus, notifyUser } from "@/lib/server/payoutHelpers";
import { formatNGN, periodLabel } from "@/lib/earningsConfig";
import { settlePaystackReference, SettlementError } from "@/lib/server/settlePaystackCharge";
import type { PayoutRun } from "@/types";

export const dynamic = "force-dynamic";

/** Paystack webhook — the only thing that ever moves a payout from "Processing" to "Paid" or "Failed"
 * after the transfer request itself. Register `https://<your-domain>/api/paystack/webhook` under
 * Paystack Dashboard -> Settings -> API Keys & Webhooks. The request is authenticated by an HMAC
 * SHA-512 of the raw body signed with the secret key (x-paystack-signature); anything else is
 * rejected before it touches Firestore. */
export async function POST(request: Request) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return NextResponse.json({ ok: false }, { status: 500 });

  const raw = await request.text();
  const signature = request.headers.get("x-paystack-signature") ?? "";
  const expected = createHmac("sha512", secret).update(raw).digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ ok: false }, { status: 401 });

  let event: { event?: string; data?: {
    reference?: string; reason?: string; status?: string; metadata?: { uid?: string; type?: string };
    transaction_reference?: string; refund_reference?: string | null; amount?: string | number; currency?: string;
  } };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const kind = event.event;
  const reference = event.data?.reference;

  // Refund notifications use transaction_reference (not data.reference). Keep a
  // durable, idempotent record for every signed lifecycle event. Only "processed"
  // means the customer's money has actually been returned.
  if (typeof kind === "string" && kind.startsWith("refund.")) {
    const refund = event.data;
    const transactionReference = refund?.transaction_reference;
    const refundStatus = kind.slice("refund.".length);
    const amountKobo = typeof refund?.amount === "string" && /^\d+$/.test(refund.amount)
      ? Number(refund.amount)
      : typeof refund?.amount === "number" ? refund.amount : NaN;
    if (typeof transactionReference !== "string" ||
        !/^[A-Za-z0-9_.-]{6,160}$/.test(transactionReference) ||
        !["pending", "processing", "needs-attention", "failed", "processed"].includes(refundStatus) ||
        !Number.isSafeInteger(amountKobo) || amountKobo <= 0 || refund?.currency !== "NGN") {
      console.warn("[paystack webhook] Ignoring malformed refund event.");
      return NextResponse.json({ ok: true, ignored: true });
    }

    const db = adminDb();
    const chargeRef = db.collection("paystackCharges").doc(transactionReference);
    const eventKey = createHash("sha256").update(raw).digest("hex");
    const refundEventRef = db.collection("paystackRefundEvents").doc(eventKey);
    const outcome = await db.runTransaction(async (tx) => {
      const [eventSnap, chargeSnap] = await Promise.all([tx.get(refundEventRef), tx.get(chargeRef)]);
      if (eventSnap.exists) return "duplicate";
      const charge = chargeSnap.data() as { uid?: string; kind?: string; chargedAmountKobo?: number; coinsCredited?: number; paidCoinsCredited?: number; bonusCoinsCredited?: number } | undefined;
      const userRef = charge?.uid ? db.collection("users").doc(charge.uid) : null;
      const userSnap = userRef && refundStatus === "processed" ? await tx.get(userRef) : null;
      const needsReview = refundStatus === "processed" && (!charge || !userSnap?.exists);
      tx.create(refundEventRef, {
        event: kind, status: refundStatus, transactionReference,
        uid: charge?.uid ?? null, chargeKind: charge?.kind ?? null,
        chargeAmountKobo: charge?.chargedAmountKobo ?? null,
        coinsCredited: charge?.coinsCredited ?? null,
        paidCoinsCredited: charge?.paidCoinsCredited ?? null,
        bonusCoinsCredited: charge?.bonusCoinsCredited ?? null,
        refundReference: refund?.refund_reference ?? null,
        amountKobo, currency: refund.currency,
        chargeFound: !!charge, reviewRequired: needsReview || refundStatus === "processed",
        receivedAt: new Date().toISOString(),
      });
      if (chargeSnap.exists) {
        tx.set(chargeRef, {
          lastRefundStatus: refundStatus,
          lastRefundAmountKobo: amountKobo,
          lastRefundReference: refund?.refund_reference ?? null,
          lastRefundEventAt: new Date().toISOString(),
        }, { merge: true });
      }
      if (refundStatus === "processed" && userRef && userSnap?.exists) {
        const reviewField = charge?.kind === "coins" ? "coinWalletReviewRequired" : "billingReviewRequired";
        tx.set(userRef, {
          [reviewField]: true,
          ...(charge?.kind === "coins"
            ? { coinWalletReviewReason: "A Paystack coin-pack refund was processed. Reconcile the affected purchase before allowing further coin spending." }
            : { billingReviewReason: "A Paystack refund was processed. Review the affected paid entitlement." }),
          billingReviewTransactionReference: transactionReference,
          billingReviewAt: new Date().toISOString(),
        }, { merge: true });
      }
      return needsReview ? "unmatched" : "recorded";
    });
    if (outcome === "unmatched") {
      console.error("[paystack webhook] Processed refund needs manual reconciliation:", transactionReference);
    }
    return NextResponse.json({ ok: true, refund: outcome });
  }
  // Browser callbacks are not reliable after redirects, tab closure or network
  // loss. Paystack retries this signed charge-success notification instead.
  if (kind === "charge.success") {
    const uid = event.data?.metadata?.uid;
    // The signed event may omit its product type even though transaction/verify
    // returns the full metadata. Only the VERIFIED Paystack response may decide
    // which item is credited.
    if (typeof reference !== "string" || typeof uid !== "string" ||
        !/^[A-Za-z0-9_.-]{6,160}$/.test(reference) || !uid.trim()) {
      return NextResponse.json({ ok: true, ignored: true });
    }
    try {
      const result = await settlePaystackReference(uid, reference);
      return NextResponse.json({ ok: true, settled: true, alreadySettled: !!result.alreadySettled });
    } catch (error) {
      // An upstream outage, missing profile, or missing server credentials
      // should return non-2xx so Paystack can retry. Permanent invalid
      // transactions do not deserve infinite retries.
      // 402 is NOT permanently invalid: Paystack may send charge.success
      // before transaction/verify reflects success. Ask for another delivery.
      if (error instanceof SettlementError && [400, 403].includes(error.status)) {
        console.warn("[paystack webhook] Invalid charge ignored:", error.message);
        return NextResponse.json({ ok: true, ignored: true });
      }
      console.error("[paystack webhook] Settlement deferred:", error);
      return NextResponse.json({ ok: false, retry: true }, { status: 503 });
    }
  }
  if (!reference || !kind || !["transfer.success", "transfer.failed", "transfer.reversed"].includes(kind)) {
    return NextResponse.json({ ok: true, ignored: true }); // not ours — always 200 so Paystack stops retrying
  }

  const db = adminDb();
  const link = (await db.collection("payoutTransfers").doc(reference).get()).data() as { payoutId: string; uid: string } | undefined;
  if (!link) return NextResponse.json({ ok: true, ignored: true });

  const paid = kind === "transfer.success";
  const reason = paid ? undefined : event.data?.reason || (kind === "transfer.reversed" ? "Transfer was reversed" : "Transfer failed");
  const runRef = db.collection("payouts").doc(link.payoutId);

  const notify = await db.runTransaction(async (tx) => {
    const snap = await tx.get(runRef);
    if (!snap.exists) return null;
    const run = { id: snap.id, ...snap.data() } as PayoutRun;
    const line = run.creators.find((l) => l.uid === link.uid);
    if (!line || line.status === "paid" || line.status === (paid ? "paid" : "failed")) return null; // already applied
    const at = new Date().toISOString();

    line.status = paid ? "paid" : "failed";
    if (paid) line.paidAt = at;
    if (reason) line.failureReason = reason;
    else delete line.failureReason;

    const { status, failedCount } = deriveRunStatus(run.creators);
    tx.update(runRef, { creators: run.creators, status, failedCount, updatedAt: at });
    tx.set(
      db.collection("earnings").doc(`${run.id}_${link.uid}`),
      { payoutStatus: line.status, ...(paid ? { paidAt: at } : {}), ...(reason ? { failureReason: reason } : {}) },
      { merge: true }
    );
    return { amount: line.finalPayoutNGN, period: run.period, bankName: line.bankName };
  });

  if (notify) {
    await notifyUser(
      db,
      link.uid,
      paid ? "Payout received ✅" : "Payout couldn't be completed",
      paid
        ? `${formatNGN(notify.amount)} for ${periodLabel(notify.period)} has landed in your ${notify.bankName ?? "bank"} account.`
        : `Your ${formatNGN(notify.amount)} payout for ${periodLabel(notify.period)} failed (${reason}). We'll be in touch to sort it out.`,
      "/creator"
    );
  }

  return NextResponse.json({ ok: true });
}

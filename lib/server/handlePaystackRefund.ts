import "server-only";
import { createHash } from "crypto";
import { adminDb } from "@/lib/server/firebaseAdmin";

export type PaystackRefundEvent = {
  id?: number | string;
  status?: string;
  transaction_reference?: string;
  refund_reference?: string | null;
  amount?: number | string;
  currency?: string;
};

const ACTIVE_REFUND_STATES = new Set(["pending", "processing", "needs-attention"]);
const TERMINAL_REFUND_STATES = new Set(["failed", "processed"]);

/**
 * Records Paystack refund lifecycle events idempotently.
 *
 * A completed refund is deliberately NOT auto-debited from a fungible wallet:
 * coins may already have been spent and may have generated creator liabilities.
 * Instead, Purchased Coin spending is frozen and the account is flagged for
 * an evidence-based admin reconciliation.
 */
export async function handlePaystackRefundEvent(event: PaystackRefundEvent): Promise<{
  recorded: boolean;
  matched: boolean;
  reviewRequired: boolean;
}> {
  const reference = typeof event.transaction_reference === "string" ? event.transaction_reference : "";
  const status = typeof event.status === "string" ? event.status.toLowerCase() : "";
  const amount = typeof event.amount === "string" || typeof event.amount === "number" ? Number(event.amount) : NaN;
  const currency = typeof event.currency === "string" ? event.currency : "";

  if (!/^[A-Za-z0-9_.-]{6,160}$/.test(reference) ||
      (!ACTIVE_REFUND_STATES.has(status) && !TERMINAL_REFUND_STATES.has(status)) ||
      !Number.isSafeInteger(amount) || amount <= 0 || currency !== "NGN") {
    return { recorded: false, matched: false, reviewRequired: false };
  }

  const hasStableIdentity = event.id != null ||
    (typeof event.refund_reference === "string" && event.refund_reference.length > 0);
  const identity = event.id != null ? String(event.id)
    : event.refund_reference ? event.refund_reference
    : `${reference}:${amount}`;
  const refundId = createHash("sha256").update(`${reference}:${identity}`).digest("hex");
  const db = adminDb();
  const chargeRef = db.collection("paystackCharges").doc(reference);

  // The same refund can reach us twice with different identity fields: the webhook payload
  // often has only a refund reference, while Paystack's refund list (admin "Check Paystack")
  // has the refund id. Reuse an existing record for the same charge and amount whose ids don't
  // contradict this one, so one refund never becomes two holds or two items to reconcile.
  const recordId = await existingRecordId(db, reference, amount, refundId, event);
  const refundRef = db.collection("paystackRefunds").doc(recordId);

  return db.runTransaction(async (tx) => {
    const [chargeSnap, refundSnap] = await Promise.all([tx.get(chargeRef), tx.get(refundRef)]);
    const charge = chargeSnap.exists ? chargeSnap.data() ?? {} : {};
    const prior = refundSnap.exists ? refundSnap.data() ?? {} : {};
    const isCoinPurchase = chargeSnap.exists && charge.kind === "coins" && typeof charge.uid === "string";
    const controlRef = isCoinPurchase ? db.collection("coinWalletControls").doc(charge.uid as string) : null;
    const controlSnap = controlRef ? await tx.get(controlRef) : null;
    const control = controlSnap?.exists ? controlSnap.data() ?? {} : {};

    const priorStatus = typeof prior.status === "string" ? prior.status : "";
    const alreadyTerminal = TERMINAL_REFUND_STATES.has(priorStatus);
    if (alreadyTerminal) {
      return {
        recorded: false,
        matched: isCoinPurchase,
        reviewRequired: control.coinRefundReviewRequired === true,
      };
    }

    let holdCount = Number.isSafeInteger(control.coinRefundHoldCount) && Number(control.coinRefundHoldCount) >= 0
      ? Number(control.coinRefundHoldCount) : 0;
    let holdApplied = prior.holdApplied === true;
    let reviewRequired = control.coinRefundReviewRequired === true;

    if (isCoinPurchase) {
      if ((ACTIVE_REFUND_STATES.has(status) || status === "processed") && !holdApplied) {
        holdCount += 1;
        holdApplied = true;
      }
      if (status === "failed" && holdApplied) {
        if (hasStableIdentity) {
          holdCount = Math.max(0, holdCount - 1);
          holdApplied = false;
        } else {
          // Paystack's documented pending payload may omit both refund ID fields.
          // Do not release a hold on an ambiguous failure: another same-value partial
          // refund could still be pending. Require manual reconciliation instead.
          reviewRequired = true;
        }
      }
      if (status === "processed") reviewRequired = true;

      tx.set(controlRef!, {
        coinRefundHoldCount: holdCount,
        coinRefundHold: holdCount > 0 || reviewRequired,
        coinRefundReviewRequired: reviewRequired,
        updatedAt: new Date().toISOString(),
      }, { merge: true });
    }

    // Record refund state on EVERY settled charge kind. The Platinum pool close excludes any
    // charge with refund activity, so a refunded subscription can never fund creator payouts;
    // a processed Platinum/verification refund is flagged for an admin to revoke the entitlement.
    if (chargeSnap.exists) {
      tx.update(chargeRef, {
        refundStatus: status,
        refundAmountKobo: amount,
        refundCurrency: currency,
        refundUpdatedAt: new Date().toISOString(),
        ...(status === "processed" ? { refundReviewRequired: true } : {}),
        ...(status === "processed" && charge.kind !== "coins" ? { entitlementReviewRequired: true } : {}),
      });
    }

    tx.set(refundRef, {
      refundId: recordId,
      transactionReference: reference,
      refundReference: event.refund_reference ?? prior.refundReference ?? null,
      paystackRefundId: event.id != null ? String(event.id) : prior.paystackRefundId ?? null,
      status,
      amountKobo: amount,
      currency,
      matched: isCoinPurchase,
      chargeKind: chargeSnap.exists ? charge.kind ?? null : null,
      holdApplied,
      identityAmbiguous: !hasStableIdentity,
      ...(isCoinPurchase ? { uid: charge.uid } : {}),
      updatedAt: new Date().toISOString(),
      // Always reviewed: a refund on a charge we have no record of still moved money.
      ...(status === "processed" ? { reconciliationRequired: true } : {}),
    }, { merge: true });

    return { recorded: true, matched: isCoinPurchase, reviewRequired };
  });
}

type RefundDb = ReturnType<typeof adminDb>;

async function existingRecordId(
  db: RefundDb,
  reference: string,
  amount: number,
  refundId: string,
  event: PaystackRefundEvent,
): Promise<string> {
  const snap = await db.collection("paystackRefunds").where("transactionReference", "==", reference).limit(50).get();
  if (snap.docs.some((d) => d.id === refundId)) return refundId;
  const incomingId = event.id != null ? String(event.id) : null;
  const incomingRef = typeof event.refund_reference === "string" && event.refund_reference ? event.refund_reference : null;
  const match = snap.docs.find((d) => {
    const x = d.data() ?? {};
    if (Number(x.amountKobo) !== amount) return false;
    const knownId = typeof x.paystackRefundId === "string" ? x.paystackRefundId : null;
    const knownRef = typeof x.refundReference === "string" && x.refundReference ? x.refundReference : null;
    if (incomingId && knownId && incomingId !== knownId) return false;
    if (incomingRef && knownRef && incomingRef !== knownRef) return false;
    // Two ambiguous same-amount refunds (no ids at all) stay separate, as before.
    return !!(incomingId || incomingRef || knownId || knownRef);
  });
  return match ? match.id : refundId;
}

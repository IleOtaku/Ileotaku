import "server-only";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { formatKobo } from "@/lib/earningsConfig";
import { NotificationType } from "@/types";
import { pushNotice } from "./noticePush";

/**
 * Card disputes (chargebacks), from Paystack's signed webhook:
 *   charge.dispute.create / charge.dispute.remind → open
 *   charge.dispute.resolve → won (resolution "declined": we contested and kept the money)
 *                            or lost (anything else: the money went back to the cardholder)
 *
 * Handled like refunds (handlePaystackRefund.ts), by people, not automatically:
 *  - the buyer's Purchased Coins are frozen while the dispute is open, and stay frozen for an
 *    admin to reconcile if it's lost (the coins may already have been spent on creators);
 *  - the charge is flagged, so a disputed Platinum payment never funds the creator pool;
 *  - finance admins are told at once, with Paystack's deadline, because an unanswered dispute
 *    is lost by default. Respond in the Paystack dashboard.
 * Creator earnings bought with that money are still inside their 31-day hold, so an admin can
 * claw them back with a ledger adjustment before anything is paid out.
 */
export type PaystackDisputeEvent = {
  kind: string;
  id?: number | string;
  status?: string;
  resolution?: string | null;
  refund_amount?: number | string;
  currency?: string;
  transaction_reference?: string;
  dueAt?: string | null;
  category?: string;
};

export type DisputeState = "open" | "won" | "lost";

export function disputeState(kind: string, resolution: unknown): DisputeState | null {
  if (kind === "charge.dispute.create" || kind === "charge.dispute.remind") return "open";
  if (kind === "charge.dispute.resolve") return resolution === "declined" ? "won" : "lost";
  return null;
}

export async function handlePaystackDisputeEvent(event: PaystackDisputeEvent): Promise<{
  recorded: boolean; matched: boolean; state: DisputeState | null;
}> {
  const state = disputeState(event.kind, event.resolution);
  const reference = typeof event.transaction_reference === "string" ? event.transaction_reference : "";
  const disputeId = event.id != null ? String(event.id) : "";
  const amount = Number(event.refund_amount);
  const currency = typeof event.currency === "string" ? event.currency : "";
  if (!state || !/^[A-Za-z0-9_.-]{6,160}$/.test(reference) || !/^[A-Za-z0-9_-]{1,64}$/.test(disputeId) || currency !== "NGN") {
    return { recorded: false, matched: false, state: null };
  }
  const amountKobo = Number.isSafeInteger(amount) && amount > 0 ? amount : 0;
  const dueAt = typeof event.dueAt === "string" && !Number.isNaN(Date.parse(event.dueAt)) ? event.dueAt : null;
  const db = adminDb();
  const chargeRef = db.collection("paystackCharges").doc(reference);
  const disputeRef = db.collection("paystackDisputes").doc(disputeId);
  const now = new Date().toISOString();

  const result = await db.runTransaction(async (tx) => {
    const [chargeSnap, disputeSnap] = await Promise.all([tx.get(chargeRef), tx.get(disputeRef)]);
    const charge = chargeSnap.exists ? chargeSnap.data() ?? {} : {};
    const prior = disputeSnap.exists ? disputeSnap.data() ?? {} : {};
    const isCoinPurchase = chargeSnap.exists && charge.kind === "coins" && typeof charge.uid === "string";
    const controlRef = isCoinPurchase ? db.collection("coinWalletControls").doc(charge.uid as string) : null;
    const controlSnap = controlRef ? await tx.get(controlRef) : null;
    const control = controlSnap?.exists ? controlSnap.data() ?? {} : {};

    const priorState = prior.state as DisputeState | undefined;
    // A resolved dispute is final; late or replayed "open" events change nothing.
    if (priorState === "won" || priorState === "lost") return { recorded: false, matched: isCoinPurchase, fresh: false, charge, dueAt: null };

    let holdApplied = prior.holdApplied === true;
    if (isCoinPurchase) {
      let holdCount = Number.isSafeInteger(control.coinRefundHoldCount) && Number(control.coinRefundHoldCount) >= 0
        ? Number(control.coinRefundHoldCount) : 0;
      let reviewRequired = control.coinRefundReviewRequired === true;
      if (state !== "won" && !holdApplied) { holdCount += 1; holdApplied = true; }
      if (state === "won" && holdApplied) { holdCount = Math.max(0, holdCount - 1); holdApplied = false; }
      if (state === "lost") reviewRequired = true;
      tx.set(controlRef!, {
        coinRefundHoldCount: holdCount,
        coinRefundHold: holdCount > 0 || reviewRequired,
        coinRefundReviewRequired: reviewRequired,
        updatedAt: now,
      }, { merge: true });
    }
    if (chargeSnap.exists) {
      tx.update(chargeRef, {
        disputeStatus: state,
        disputeId,
        disputeAmountKobo: amountKobo,
        disputeUpdatedAt: now,
        ...(state === "lost" ? { refundReviewRequired: true } : {}),
        ...(state === "lost" && charge.kind !== "coins" ? { entitlementReviewRequired: true } : {}),
      });
    }
    tx.set(disputeRef, {
      disputeId,
      transactionReference: reference,
      state,
      paystackStatus: typeof event.status === "string" ? event.status : null,
      resolution: typeof event.resolution === "string" ? event.resolution : null,
      category: typeof event.category === "string" ? event.category : null,
      amountKobo,
      currency,
      // Retries and reminders can omit the deadline; never wipe one we already have.
      ...(dueAt ? { dueAt } : {}),
      matched: chargeSnap.exists,
      chargeKind: chargeSnap.exists ? charge.kind ?? null : null,
      ...(typeof charge.uid === "string" ? { uid: charge.uid } : {}),
      holdApplied,
      // Lost disputes need a person: reconcile the coins, claw back creator earnings, revoke a
      // disputed membership. Cleared only through /api/admin/payment-issues.
      reviewRequired: state === "lost" ? true : prior.reviewRequired === true,
      ...(disputeSnap.exists ? {} : { openedAt: now }),
      ...(state !== "open" ? { resolvedAt: now } : {}),
      updatedAt: now,
    }, { merge: true });
    return { recorded: true, matched: isCoinPurchase, fresh: !disputeSnap.exists, charge, dueAt: dueAt ?? (typeof prior.dueAt === "string" ? prior.dueAt : null) };
  });

  // Tell finance admins straight away (outside the transaction; a failure here never loses the
  // dispute record). Deterministic IDs, so Paystack's retries don't spam anyone.
  if (result.recorded && (result.fresh || state !== "open" || event.kind === "charge.dispute.remind")) {
    const admins = await db.collection("users").where("isAdmin", "==", true).limit(50).get().catch(() => null);
    const what = result.charge?.kind === "coins" ? "a coin purchase" : typeof result.charge?.kind === "string" ? `a ${result.charge.kind} payment` : "a payment";
    const deadline = result.dueAt;
    const due = deadline ? ` Respond in the Paystack dashboard before ${new Date(deadline).toUTCString()}, or it's lost automatically.` : " Respond in the Paystack dashboard.";
    const title = state === "open" ? (event.kind === "charge.dispute.remind" ? "Reminder: card dispute waiting" : "Card dispute opened")
      : state === "won" ? "Card dispute won" : "Card dispute lost";
    const body = state === "open" ? `A cardholder disputed ${formatKobo(amountKobo)} on ${what} (${reference}).${due} Their coins are frozen meanwhile.`
      : state === "won" ? `We kept the ${formatKobo(amountKobo)} on ${reference}. The coin freeze from this dispute has been lifted.`
      : `${formatKobo(amountKobo)} on ${reference} went back to the cardholder. Reconcile it in Admin → Finance → Payment issues.`;
    await Promise.all((admins?.docs ?? [])
      .filter((d) => { const t = d.data().adminType; return t === undefined || t === "super" || t === "accountant"; })
      .map(async (d) => {
        const id = `dispute_${disputeId}_${state}${event.kind === "charge.dispute.remind" ? "_remind" : ""}`;
        const notice = { type: NotificationType.PAYMENT_ISSUE, title, body, actionURL: "/admin?tab=finance", sentByName: "ÍléOtaku Finance", isRead: false, createdAt: now };
        try { await d.ref.collection("notifications").doc(id).set(notice); } catch { return; }
        await pushNotice(d.id, id, notice, { checkReceipts: false });
      }));
  }
  return { recorded: result.recorded, matched: result.matched, state };
}

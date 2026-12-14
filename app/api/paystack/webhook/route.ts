import { createHmac, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { deriveLegacyRunStatus, notifyUser } from "@/lib/server/payoutHelpers";
import { formatKobo, formatNGN, periodLabel } from "@/lib/earningsConfig";
import { applyTransferOutcome } from "@/lib/server/payoutRuns";
import { settlePaystackReference, SettlementError } from "@/lib/server/settlePaystackCharge";
import { recordSignal } from "@/lib/server/antiCheat";
import { handlePaystackRefundEvent } from "@/lib/server/handlePaystackRefund";
import { handlePaystackDisputeEvent } from "@/lib/server/handlePaystackDispute";
import type { LegacyPayoutRun } from "@/types";

export const dynamic = "force-dynamic";

/** Paystack webhook — settles charges and refunds, and moves payout transfers to paid / failed /
 * reversed. A failed or reversed transfer (even one that had already succeeded) returns the money
 * to the creator's ledger balance, so it is paid again in the next run. Register `https://<your-domain>/api/paystack/webhook` under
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
    id?: number | string;
    reference?: string;
    transaction_reference?: string;
    refund_reference?: string | null;
    transaction?: { reference?: string };
    resolution?: string | null;
    refund_amount?: number | string;
    dueAt?: string | null;
    category?: string;
    amount?: number | string;
    currency?: string;
    reason?: string;
    status?: string;
    metadata?: { uid?: string; type?: string };
  } };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const kind = event.event;
  const reference = event.data?.reference;

  // Card disputes (chargebacks): freeze, flag and alert admins; people resolve them.
  if (kind?.startsWith("charge.dispute.")) {
    try {
      const result = await handlePaystackDisputeEvent({
        kind,
        id: event.data?.id,
        status: event.data?.status,
        resolution: event.data?.resolution,
        refund_amount: event.data?.refund_amount ?? event.data?.amount,
        currency: event.data?.currency,
        transaction_reference: event.data?.transaction?.reference ?? event.data?.transaction_reference,
        dueAt: event.data?.dueAt,
        category: event.data?.category,
      });
      return NextResponse.json({ ok: true, disputeRecorded: result.recorded, state: result.state });
    } catch (error) {
      console.error("[paystack webhook] Dispute event deferred:", error);
      return NextResponse.json({ ok: false, retry: true }, { status: 503 });
    }
  }

  if (kind?.startsWith("refund.")) {
    const refundStatus = event.data?.status ?? kind.slice("refund.".length);
    try {
      const result = await handlePaystackRefundEvent({
        id: event.data?.id,
        status: refundStatus,
        transaction_reference: event.data?.transaction_reference ?? event.data?.transaction?.reference,
        refund_reference: event.data?.refund_reference,
        amount: event.data?.amount,
        currency: event.data?.currency,
      });
      return NextResponse.json({ ok: true, refundRecorded: result.recorded, matchedCoinPurchase: result.matched, reviewRequired: result.reviewRequired });
    } catch (error) {
      console.error("[paystack webhook] Refund event deferred:", error);
      return NextResponse.json({ ok: false, retry: true }, { status: 503 });
    }
  }

  // Browser callbacks are not reliable after redirects, tab closure or network
  // loss. Paystack retries this signed charge-success notification instead.
  if (kind === "charge.success") {
    if (typeof reference !== "string" || !/^[A-Za-z0-9_.-]{6,160}$/.test(reference)) {
      console.error("[paystack webhook] charge.success missing a valid reference");
      return NextResponse.json({ ok: false, retry: true }, { status: 503 });
    }

    let uid = event.data?.metadata?.uid;
    try {
      // Webhook payloads can omit metadata. Recover the account from Paystack's
      // authenticated verify endpoint rather than acknowledging and dropping a
      // successful charge. The settlement helper verifies the transaction and
      // checks that this UID matches the verified metadata before any credit.
      if (typeof uid !== "string" || !uid.trim()) {
        const verifyResponse = await fetch(
          "https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference),
          {
            headers: { Authorization: "Bearer " + secret },
            cache: "no-store",
            signal: AbortSignal.timeout(12000),
          }
        );
        if (!verifyResponse.ok) {
          console.error("[paystack webhook] UID recovery verification unavailable", { reference, status: verifyResponse.status });
          return NextResponse.json({ ok: false, retry: true }, { status: 503 });
        }
        const verified = await verifyResponse.json() as {
          data?: { status?: string; metadata?: { uid?: unknown } };
        };
        const verifiedUid = verified.data?.metadata?.uid;
        if (verified.data?.status !== "success" || typeof verifiedUid !== "string" || !verifiedUid.trim()) {
          // Do not return 200 here. A paid transaction with incomplete metadata
          // needs investigation/retry, not silent loss.
          console.error("[paystack webhook] Successful charge lacks recoverable buyer UID", { reference });
          return NextResponse.json({ ok: false, retry: true, reconciliationRequired: true }, { status: 503 });
        }
        uid = verifiedUid;
      }

      const result = await settlePaystackReference(uid, reference);
      console.info("[paystack webhook] Charge settled", { reference, alreadySettled: !!result.alreadySettled });
      return NextResponse.json({ ok: true, settled: true, alreadySettled: !!result.alreadySettled });
    } catch (error) {
      // 400/403 are permanent validation failures; 402 means Paystack verify
      // has not caught up yet and remains retryable.
      if (error instanceof SettlementError && [400, 403].includes(error.status)) {
        console.warn("[paystack webhook] Invalid charge ignored", { reference, message: error.message });
        if (error.cheat === "underpaid" && typeof uid === "string" && uid)
          await recordSignal(uid, "payment_fraud", { route: "paystack/webhook", detail: `underpaid ${reference.slice(0, 60)}` });
        return NextResponse.json({ ok: true, ignored: true });
      }
      console.error("[paystack webhook] Settlement deferred", { reference, error });
      return NextResponse.json({ ok: false, retry: true }, { status: 503 });
    }
  }
  if (!reference || !kind || !["transfer.success", "transfer.failed", "transfer.reversed"].includes(kind)) {
    return NextResponse.json({ ok: true, ignored: true }); // not ours — always 200 so Paystack stops retrying
  }

  const db = adminDb();
  const paid = kind === "transfer.success";
  const reason = paid ? undefined : event.data?.reason || (kind === "transfer.reversed" ? "Transfer was reversed" : "Transfer failed");

  // Ledger-era payout runs.
  try {
    const applied = await applyTransferOutcome(db, reference, {
      status: paid ? "paid" : kind === "transfer.reversed" ? "reversed" : "failed",
      ...(reason ? { reason } : {}),
    });
    if (applied) {
      if (applied.changed) {
        await notifyUser(
          db,
          applied.uid,
          paid ? "Payout received ✅" : "Payout couldn't be completed",
          paid
            ? `${formatKobo(applied.amountKobo)} has landed in your bank account.`
            : `Your ${formatKobo(applied.amountKobo)} payout ${kind === "transfer.reversed" ? "was reversed" : "failed"} (${reason}). The money is back in your creator balance and will be included in the next payout — check your bank details in Creator Studio → Payout.`,
          "/creator"
        );
      }
      return NextResponse.json({ ok: true });
    }
  } catch (error) {
    console.error("[paystack webhook] transfer outcome deferred", { reference, error });
    return NextResponse.json({ ok: false, retry: true }, { status: 503 });
  }

  // Pre-ledger `payouts/{YYYY-MM}` runs (read-only history; kept so in-flight legacy transfers resolve).
  const link = (await db.collection("payoutTransfers").doc(reference).get()).data() as { payoutId?: string; uid?: string } | undefined;
  if (!link?.payoutId || !link.uid) return NextResponse.json({ ok: true, ignored: true });
  const runRef = db.collection("payouts").doc(link.payoutId);

  const notify = await db.runTransaction(async (tx) => {
    const snap = await tx.get(runRef);
    if (!snap.exists) return null;
    const run = { id: snap.id, ...snap.data() } as LegacyPayoutRun;
    const line = run.creators.find((l) => l.uid === link.uid);
    if (!line) return null;
    const target = paid ? "paid" : "failed";
    if (line.status === target) return null; // already applied
    const reversedAfterPaid = !paid && line.status === "paid";
    const at = new Date().toISOString();

    line.status = target;
    if (paid) line.paidAt = at;
    if (reason) line.failureReason = reversedAfterPaid ? `${reason} (after it had been marked paid)` : reason;
    else delete line.failureReason;

    const { status, failedCount } = deriveLegacyRunStatus(run.creators);
    tx.update(runRef, {
      creators: run.creators, status, failedCount, updatedAt: at,
      ...(reversedAfterPaid ? { lastError: `${line.displayName}'s transfer was reversed after payment — reconcile manually.` } : {}),
    });
    tx.set(
      db.collection("earnings").doc(`${run.id}_${link.uid}`),
      { payoutStatus: line.status, ...(paid ? { paidAt: at } : {}), ...(line.failureReason ? { failureReason: line.failureReason } : {}) },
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

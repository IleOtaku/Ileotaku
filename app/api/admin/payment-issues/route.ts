import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { syncPaystackRefunds } from "@/lib/server/syncPaystackRefunds";

export const dynamic = "force-dynamic";

const ID = /^[A-Za-z0-9_.:-]{1,200}$/;

type Issue = {
  kind: "dispute" | "refund";
  id: string;
  reference: string;
  amountKobo: number;
  state: string;
  uid: string | null;
  chargeKind: string | null;
  dueAt: string | null;
  at: string | null;
  needsReconciling: boolean;
  buyer?: { displayName: string; handle: string | null; coinsFrozen: boolean } | null;
};

/**
 * Admin → Finance → Payment issues. Card disputes and refunds are reconciled by people (no paid
 * automation):
 *   GET   (accountant or super admin) → open disputes (answer them in Paystack before the
 *         deadline) and lost disputes / processed refunds waiting to be reconciled
 *         plus refunds still in progress at Paystack (shown for information)
 *   POST  { action: "sync" } (accountant or super admin) → "Check Paystack": pulls Paystack's own
 *         refund list and records anything the webhook missed (same handler, idempotent)
 *   POST  { action: "reconcile", kind, id, note } (super admin) → after you've dealt with it
 *         (removed unspent coins, clawed back creator earnings with a ledger adjustment, revoked a
 *         disputed membership), mark it done. That releases its coin freeze; the buyer's coins
 *         unlock once nothing else about them is outstanding. Audited in paymentIssueAudit.
 */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "accountant");
    const db = adminDb();
    const [openDisputes, reviewDisputes, refunds, activeRefunds] = await Promise.all([
      db.collection("paystackDisputes").where("state", "==", "open").limit(200).get(),
      db.collection("paystackDisputes").where("reviewRequired", "==", true).limit(200).get(),
      db.collection("paystackRefunds").where("reconciliationRequired", "==", true).limit(200).get(),
      db.collection("paystackRefunds").where("status", "in", ["pending", "processing", "needs-attention"]).limit(200).get(),
    ]);
    const issues = new Map<string, Issue>();
    for (const d of [...openDisputes.docs, ...reviewDisputes.docs]) {
      const x = d.data();
      issues.set(`dispute:${d.id}`, {
        kind: "dispute", id: d.id, reference: String(x.transactionReference ?? ""), amountKobo: Number(x.amountKobo) || 0,
        state: String(x.state ?? ""), uid: typeof x.uid === "string" ? x.uid : null, chargeKind: x.chargeKind ?? null,
        dueAt: typeof x.dueAt === "string" ? x.dueAt : null, at: x.openedAt ?? x.updatedAt ?? null,
        needsReconciling: x.reviewRequired === true,
      });
    }
    for (const d of [...activeRefunds.docs, ...refunds.docs]) {
      const x = d.data();
      issues.set(`refund:${d.id}`, {
        kind: "refund", id: d.id, reference: String(x.transactionReference ?? ""), amountKobo: Number(x.amountKobo) || 0,
        state: String(x.status ?? ""), uid: typeof x.uid === "string" ? x.uid : null, chargeKind: x.chargeKind ?? null,
        dueAt: null, at: x.updatedAt ?? null, needsReconciling: x.reconciliationRequired === true,
      });
    }
    const uids = Array.from(new Set(Array.from(issues.values()).map((i) => i.uid).filter((u): u is string => !!u)));
    const buyers = new Map<string, Issue["buyer"]>();
    for (let i = 0; i < uids.length; i += 100) {
      const chunk = uids.slice(i, i + 100);
      const [users, controls] = await Promise.all([
        db.getAll(...chunk.map((u) => db.collection("users").doc(u))),
        db.getAll(...chunk.map((u) => db.collection("coinWalletControls").doc(u))),
      ]);
      chunk.forEach((u, n) => {
        const p = users[n]?.data() ?? {};
        buyers.set(u, {
          displayName: typeof p.displayName === "string" ? p.displayName : "Unknown",
          handle: typeof p.handle === "string" ? p.handle : null,
          coinsFrozen: controls[n]?.data()?.coinRefundHold === true,
        });
      });
    }
    const list = Array.from(issues.values())
      .map((i) => ({ ...i, buyer: i.uid ? buyers.get(i.uid) ?? null : null }))
      .sort((a, b) => String(a.dueAt ?? a.at ?? "").localeCompare(String(b.dueAt ?? b.at ?? "")));
    return Response.json({ success: true, issues: list }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; kind?: unknown; id?: unknown; note?: unknown };
    if (body.action === "sync") {
      await authenticate(request, "accountant");
      const secret = process.env.PAYSTACK_SECRET_KEY;
      if (!secret) throw new HttpError(503, "Paystack isn't configured on the server.");
      try {
        const result = await syncPaystackRefunds({ secret });
        return Response.json({ success: true, ...result });
      } catch (error) {
        throw new HttpError(502, error instanceof Error ? error.message : "Couldn't reach Paystack.");
      }
    }
    const caller = await authenticate(request, "super");
    if (body.action !== "reconcile") throw new HttpError(400, "Unknown action.");
    if (body.kind !== "dispute" && body.kind !== "refund") throw new HttpError(400, "Unknown issue type.");
    const id = typeof body.id === "string" && ID.test(body.id) ? body.id : "";
    if (!id) throw new HttpError(400, "Invalid issue.");
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
    if (!note) throw new HttpError(400, "Say what you did to reconcile it (kept on record).");
    const db = adminDb();
    const isDispute = body.kind === "dispute";
    const recordRef = db.collection(isDispute ? "paystackDisputes" : "paystackRefunds").doc(id);
    const now = new Date().toISOString();

    const result = await db.runTransaction(async (tx) => {
      const record = await tx.get(recordRef);
      if (!record.exists) throw new HttpError(404, "Issue not found.");
      const r = record.data()!;
      if (isDispute && r.state === "open") throw new HttpError(409, "This dispute is still open. Answer it in Paystack; it can be reconciled once it's resolved.");
      if (isDispute ? r.reviewRequired !== true : r.reconciliationRequired !== true) throw new HttpError(409, "This was already reconciled.");
      const uid = typeof r.uid === "string" ? r.uid : null;
      const reference = typeof r.transactionReference === "string" ? r.transactionReference : "";
      const chargeRef = reference ? db.collection("paystackCharges").doc(reference) : null;
      const controlRef = uid ? db.collection("coinWalletControls").doc(uid) : null;
      const [chargeSnap, controlSnap, otherDisputes, otherRefunds] = await Promise.all([
        chargeRef ? tx.get(chargeRef) : Promise.resolve(null),
        controlRef ? tx.get(controlRef) : Promise.resolve(null),
        uid ? tx.get(db.collection("paystackDisputes").where("uid", "==", uid)) : Promise.resolve(null),
        uid ? tx.get(db.collection("paystackRefunds").where("uid", "==", uid)) : Promise.resolve(null),
      ]);
      // Anything else about this buyer still outstanding keeps their coins frozen.
      const stillOutstanding =
        (otherDisputes?.docs ?? []).some((d) => !(isDispute && d.id === id) && (d.data().state === "open" || d.data().reviewRequired === true)) ||
        (otherRefunds?.docs ?? []).some((d) => !(!isDispute && d.id === id) && (d.data().reconciliationRequired === true
          || ["pending", "processing", "needs-attention"].includes(String(d.data().status))));

      tx.update(recordRef, {
        ...(isDispute ? { reviewRequired: false } : { reconciliationRequired: false }),
        holdApplied: false, reconciledBy: caller.uid, reconciledAt: now, reconcileNote: note,
      });
      if (chargeSnap?.exists) tx.update(chargeRef!, { refundReviewRequired: false, entitlementReviewRequired: false, reconciledAt: now });
      let coinsUnfrozen = false;
      if (controlRef && controlSnap) {
        const c = controlSnap.exists ? controlSnap.data() ?? {} : {};
        const count = Number.isSafeInteger(c.coinRefundHoldCount) ? Math.max(0, Number(c.coinRefundHoldCount)) : 0;
        const holdCount = r.holdApplied === true ? Math.max(0, count - 1) : count;
        coinsUnfrozen = holdCount === 0 && !stillOutstanding;
        tx.set(controlRef, {
          coinRefundHoldCount: holdCount,
          coinRefundReviewRequired: stillOutstanding,
          coinRefundHold: holdCount > 0 || stillOutstanding,
          updatedAt: now,
        }, { merge: true });
      }
      tx.set(db.collection("paymentIssueAudit").doc(), {
        kind: body.kind, id, reference, uid, amountKobo: r.amountKobo ?? 0, action: "reconcile", note, by: caller.uid, at: now,
      });
      return { coinsUnfrozen };
    });
    return Response.json({ success: true, ...result });
  });
}

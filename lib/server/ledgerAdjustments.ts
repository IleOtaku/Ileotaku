/**
 * Manual creator-ledger corrections with separation of duties: an Accountant (or Super Admin)
 * proposes a signed amount with a written reason; a DIFFERENT Super Admin approves it, which posts
 * an `adjustment` ledger entry in the same transaction. Nothing is ever edited in place — a mistake
 * is fixed with another adjustment.
 */
import type { Firestore } from "firebase-admin/firestore";
import { MAX_ADJUSTMENT_KOBO, periodKeyOf } from "@/lib/earningsConfig";
import type { LedgerAdjustment } from "@/types";
import { postEntryInTransaction } from "./creatorLedger";
import { HttpError } from "./firebaseAdmin";
import { notifyUser } from "./payoutHelpers";
import type { Actor } from "./payoutRuns";

export const LEDGER_ADJUSTMENTS = "ledgerAdjustments";

export async function proposeAdjustment(db: Firestore, actor: Actor, input: { uid?: unknown; amountKobo?: unknown; reason?: unknown }): Promise<LedgerAdjustment> {
  const uid = typeof input.uid === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(input.uid) ? input.uid : "";
  const amountKobo = typeof input.amountKobo === "number" && Number.isSafeInteger(input.amountKobo) ? input.amountKobo : 0;
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!uid) throw new HttpError(400, "Choose a creator.");
  if (amountKobo === 0 || Math.abs(amountKobo) > MAX_ADJUSTMENT_KOBO) throw new HttpError(400, "Enter a non-zero amount up to ₦500,000 either way.");
  if (reason.length < 10) throw new HttpError(400, "Explain the adjustment (at least 10 characters) — it is shown to the approver and kept forever.");
  const profile = (await db.collection("users").doc(uid).get()).data();
  if (!profile) throw new HttpError(404, "Creator not found.");
  const ref = db.collection(LEDGER_ADJUSTMENTS).doc();
  const adjustment: LedgerAdjustment = {
    id: ref.id,
    uid,
    ...(typeof profile.displayName === "string" ? { displayName: profile.displayName } : {}),
    amountKobo,
    reason: reason.slice(0, 600),
    status: "pending",
    proposedBy: actor.uid,
    ...(actor.displayName ? { proposedByName: actor.displayName } : {}),
    proposedAt: new Date().toISOString(),
  };
  await ref.create(adjustment);
  return adjustment;
}

export async function decideAdjustment(db: Firestore, actor: Actor, id: unknown, approve: boolean, note: unknown): Promise<LedgerAdjustment> {
  if (!actor.isSuperAdmin) throw new HttpError(403, "Only a Super Admin can approve or reject adjustments.");
  if (typeof id !== "string" || !/^[A-Za-z0-9]{1,64}$/.test(id)) throw new HttpError(400, "Unknown adjustment.");
  const ref = db.collection(LEDGER_ADJUSTMENTS).doc(id);
  const decided = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpError(404, "Adjustment not found.");
    const adj = { ...(snap.data() as LedgerAdjustment), id: snap.id };
    if (adj.status !== "pending") throw new HttpError(409, `This adjustment was already ${adj.status}.`);
    if (adj.proposedBy === actor.uid) throw new HttpError(403, "You proposed this adjustment, so someone else has to decide it.");
    const at = new Date().toISOString();
    const patch = {
      status: approve ? "approved" : "rejected",
      decidedBy: actor.uid,
      ...(actor.displayName ? { decidedByName: actor.displayName } : {}),
      decidedAt: at,
      ...(typeof note === "string" && note.trim() ? { decisionNote: note.trim().slice(0, 600) } : {}),
    } as const;
    if (approve) {
      postEntryInTransaction(tx, db, {
        uid: adj.uid,
        entryId: `adjustment_${adj.id}`,
        type: "adjustment",
        amountKobo: adj.amountKobo,
        period: periodKeyOf(new Date(at)),
        description: `Adjustment: ${adj.reason}`,
        refs: { adjustmentId: adj.id, proposedBy: adj.proposedBy, approvedBy: actor.uid },
        actorUid: actor.uid,
        createdAt: at,
      });
    }
    tx.update(ref, patch);
    return { ...adj, ...patch } as LedgerAdjustment;
  });
  if (approve) {
    await notifyUser(db, decided.uid, "Earnings adjusted", `Your creator balance was adjusted: ${decided.reason}`, "/creator");
  }
  return decided;
}

export async function listAdjustments(db: Firestore, take = 50): Promise<LedgerAdjustment[]> {
  const snap = await db.collection(LEDGER_ADJUSTMENTS).orderBy("proposedAt", "desc").limit(take).get();
  return snap.docs.map((d) => ({ ...(d.data() as LedgerAdjustment), id: d.id }));
}

import { FieldValue, type Firestore, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import { deliverDM, freshViewSettings, MAX_DM_TEXT, pushDelivered, validDmId } from "./dmDelivery";

/** Server-only queue (default-deny rules): the app reads its own items through /api/dms/scheduled. */
export const SCHEDULED = "scheduledMessages";
/** The default cap; the route passes the sender's own (MEMBERSHIP_LIMITS.*.scheduled). */
export const MAX_PENDING = 50;
export const MIN_LEAD_MS = 60_000;
export const MAX_LEAD_MS = 365 * 24 * 3600_000;

export type Scheduled = {
  id: string; conversationId: string; senderId: string; participants: string[]; text: string;
  sendAt: string; createdAt: string; messageId: string; status: "pending" | "failed";
  /** Present only while pending, so failed rows never crowd the due query. */
  dueAt?: string;
  viewSettings?: ReturnType<typeof freshViewSettings>; failure?: string;
};

/** What the sender's app shows: never other people's items, never internal fields. */
export function publicItem(item: Scheduled) {
  return { id: item.id, conversationId: item.conversationId, text: item.text, sendAt: item.sendAt, status: item.status,
    ...(item.viewSettings ? { viewSettings: item.viewSettings } : {}), ...(item.failure ? { failure: item.failure } : {}) };
}

export async function scheduleMessage(db: Firestore, senderId: string, input: Record<string, unknown>, now = Date.now(), maxPending = MAX_PENDING) {
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!validDmId(input.conversationId)) throw new HttpError(400, "Invalid conversation.");
  if (!text || text.length > MAX_DM_TEXT) throw new HttpError(400, "Messages can contain 1 to 10,000 characters.");
  const sendAt = typeof input.sendAt === "string" ? Date.parse(input.sendAt) : NaN;
  if (!Number.isFinite(sendAt) || sendAt < now + MIN_LEAD_MS - 5_000) throw new HttpError(400, "Pick a time at least a minute from now.");
  if (sendAt > now + MAX_LEAD_MS) throw new HttpError(400, "You can schedule up to a year ahead.");
  const viewSettings = input.viewSettings == null ? null : freshViewSettings(input.viewSettings);
  if (input.viewSettings != null && !viewSettings) throw new HttpError(400, "Check the view settings.");
  const conversation = await db.collection("conversations").doc(input.conversationId).get();
  const participants: string[] = conversation.data()?.participants ?? [];
  if (!conversation.exists || !participants.includes(senderId)) throw new HttpError(403, "Not a participant.");
  const mine = await db.collection(SCHEDULED).where("senderId", "==", senderId).get();
  if (mine.size >= maxPending) {
    throw new HttpError(429, maxPending < MAX_PENDING
      ? `Free accounts can have ${maxPending} scheduled messages waiting. Platinum lets you schedule up to ${MAX_PENDING}.`
      : `You can have up to ${maxPending} scheduled messages.`);
  }
  const ref = db.collection(SCHEDULED).doc();
  const item: Scheduled = {
    id: ref.id, conversationId: input.conversationId, senderId, participants, text, sendAt: new Date(sendAt).toISOString(), dueAt: new Date(sendAt).toISOString(),
    createdAt: new Date(now).toISOString(), messageId: "sch-" + ref.id, status: "pending", ...(viewSettings ? { viewSettings } : {}),
  };
  await ref.create(item);
  return item;
}

export async function listScheduled(db: Firestore, senderId: string, conversationId?: string) {
  const rows = await db.collection(SCHEDULED).where("senderId", "==", senderId).get();
  return rows.docs.map((d) => ({ ...(d.data() as Scheduled), id: d.id }))
    .filter((item) => !conversationId || item.conversationId === conversationId)
    .sort((a, b) => a.sendAt.localeCompare(b.sendAt));
}

export async function cancelScheduled(db: Firestore, senderId: string, id: unknown) {
  if (!validDmId(id)) throw new HttpError(400, "Invalid scheduled message.");
  const ref = db.collection(SCHEDULED).doc(id);
  await db.runTransaction(async (tx) => {
    const row = await tx.get(ref);
    if (!row.exists || row.data()?.senderId !== senderId) throw new HttpError(404, "That scheduled message is gone.");
    tx.delete(ref);
  });
}

/** Delivers one queued message. A refusal (blocked, left the chat) stays visible to the sender as failed. */
async function release(db: Firestore, row: QueryDocumentSnapshot) {
  const item = { ...(row.data() as Scheduled), id: row.id };
  if (item.status !== "pending") return false;
  const delivery = { conversationId: item.conversationId, senderId: item.senderId, messageId: item.messageId, text: item.text, viewSettings: item.viewSettings ?? null, scheduledFor: item.sendAt };
  try {
    const delivered = await deliverDM(db, delivery);
    await row.ref.delete();
    if (delivered) await pushDelivered(delivery, delivered);
    return !!delivered;
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    await row.ref.update({ status: "failed", dueAt: FieldValue.delete(), failure: error.message.slice(0, 200), failedAt: new Date().toISOString() }).catch(() => {});
    return false;
  }
}

async function releaseRows(db: Firestore, rows: QueryDocumentSnapshot[], now: number) {
  let sent = 0;
  for (const row of rows) {
    const data = row.data() as Scheduled;
    if (data.status !== "pending" || Date.parse(data.sendAt) > now) continue;
    try { if (await release(db, row)) sent++; }
    catch (error) { console.error("[scheduled release]", String((error as { code?: string })?.code ?? "failed")); }
  }
  return sent;
}

/** Everything due across the app, for the scheduled job. */
export async function releaseDue(db: Firestore, now = Date.now(), batch = 100) {
  const due = await db.collection(SCHEDULED).where("dueAt", "<=", new Date(now).toISOString()).orderBy("dueAt", "asc").limit(batch).get();
  return releaseRows(db, due.docs, now);
}

/** Due messages to or from this person: opening the app delivers anything the job hasn't yet. */
export async function releaseDueFor(db: Firestore, uid: string, now = Date.now()) {
  const rows = await db.collection(SCHEDULED).where("participants", "array-contains", uid).get();
  return releaseRows(db, rows.docs, now);
}

/** "Send now" from the scheduled list. */
export async function sendScheduledNow(db: Firestore, senderId: string, id: unknown) {
  if (!validDmId(id)) throw new HttpError(400, "Invalid scheduled message.");
  const row = await db.collection(SCHEDULED).doc(id).get();
  if (!row.exists || row.data()?.senderId !== senderId) throw new HttpError(404, "That scheduled message is gone.");
  if (row.data()?.status === "failed") await row.ref.update({ status: "pending", dueAt: row.data()?.sendAt, failure: FieldValue.delete() });
  const fresh = await row.ref.get();
  const sent = await release(db, fresh as QueryDocumentSnapshot);
  if (!sent) {
    const after = await row.ref.get();
    if (after.exists && after.data()?.status === "failed") throw new HttpError(409, String(after.data()?.failure ?? "It couldn’t be sent."));
  }
  return sent;
}

import type { Firestore } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import { validPrivateSettings, type PrivateViewSettings } from "@/lib/privateViewPolicy";

export const MAX_DM_TEXT = 10000;
export const validDmId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,150}$/.test(value);

/** Stored outside the message, where no client can read it: `privateTexts/{conversationId}__{messageId}`. */
export const privateTextRef = (db: Firestore, conversationId: string, messageId: string) =>
  db.collection("privateTexts").doc(`${conversationId}__${messageId}`);

/** A fresh, unopened copy of the sender's chosen view rule. */
export function freshViewSettings(value: unknown): PrivateViewSettings | null {
  if (!validPrivateSettings(value)) return null;
  const s = value as PrivateViewSettings;
  return {
    mode: s.mode,
    ...(s.mode === "timed" ? { deleteAfterMinutes: s.deleteAfterMinutes } : {}),
    ...(s.mode === "multi_view" ? { maxViews: s.maxViews } : {}),
    viewCount: 0,
  };
}

type Delivery = {
  conversationId: string; senderId: string; messageId: string; text: string;
  /** View-once text: the message carries no text, the server keeps it in privateTexts. */
  viewSettings?: PrivateViewSettings | null;
  scheduledFor?: string;
};

/**
 * Writes a DM on the sender's behalf with the same checks the app's sendDM transaction makes:
 * membership, account standing, blocks and the "wait for a reply" opener rule. It also applies
 * disappearing-message expiry, unread counts and the conversation preview. Idempotent per
 * messageId. Returns the recipients to notify, or null when this id was already delivered.
 */
export async function deliverDM(db: Firestore, input: Delivery) {
  const text = input.text.trim(), privateText = !!input.viewSettings;
  if (!text || text.length > MAX_DM_TEXT) throw new HttpError(400, "Messages can contain 1 to 10,000 characters.");
  const convoRef = db.collection("conversations").doc(input.conversationId);
  const messageRef = convoRef.collection("messages").doc(input.messageId);
  const messages = convoRef.collection("messages");
  return db.runTransaction(async (tx) => {
    const [existing, conversation, sender] = await Promise.all([
      tx.get(messageRef), tx.get(convoRef), tx.get(db.collection("users").doc(input.senderId)),
    ]);
    if (existing.exists) {
      if (existing.data()?.senderId !== input.senderId) throw new HttpError(409, "This message id is taken.");
      return null;
    }
    const convo = conversation.data();
    const participants: string[] = Array.isArray(convo?.participants) ? convo!.participants : [];
    if (!conversation.exists || !participants.includes(input.senderId)) throw new HttpError(403, "This conversation is no longer available.");
    const own = sender.data();
    if (!sender.exists || own?.isBanned || own?.isDeleted || Date.parse(String(own?.suspendedUntil ?? "")) > Date.now())
      throw new HttpError(403, "This account cannot send messages right now.");
    const recipients = participants.filter((uid) => uid !== input.senderId);
    if (convo?.type !== "group") {
      const checks = await Promise.all(recipients.map(async (uid) => {
        const [person, blocked, inverse] = await Promise.all([
          tx.get(db.collection("users").doc(uid)),
          tx.get(db.collection("users").doc(input.senderId).collection("blocked").doc(uid)),
          tx.get(db.collection("users").doc(uid).collection("blocked").doc(input.senderId)),
        ]);
        return !person.exists || person.data()?.isBanned || person.data()?.isDeleted || blocked.exists || inverse.exists;
      }));
      if (checks.some(Boolean)) throw new HttpError(403, "You can’t message this account.");
      if (recipients.length === 1) {
        const [first, reply] = await Promise.all([
          tx.get(messages.orderBy("createdAt", "asc").limit(1)),
          tx.get(messages.where("senderId", "==", recipients[0]).limit(1)),
        ]);
        if (reply.empty && !first.empty && first.docs[0]!.data().senderId === input.senderId)
          throw new HttpError(409, "Wait for them to reply before sending another message.");
      }
    }
    const now = new Date().toISOString();
    const disappearing = convo?.disappearingMessages;
    const expiresAt = disappearing?.enabled && disappearing.duration > 0 ? new Date(Date.now() + disappearing.duration).toISOString() : undefined;
    tx.create(messageRef, {
      conversationId: input.conversationId, senderId: input.senderId, text: privateText ? "" : text, createdAt: now,
      ...(privateText ? { privateText: true, viewSettings: input.viewSettings } : {}),
      ...(input.scheduledFor ? { scheduledFor: input.scheduledFor } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    });
    if (privateText) tx.set(privateTextRef(db, input.conversationId, input.messageId), {
      conversationId: input.conversationId, messageId: input.messageId, senderId: input.senderId, text, createdAt: now,
    });
    const unreadCounts: Record<string, number> = { ...(convo?.unreadCounts ?? {}) };
    for (const uid of recipients) unreadCounts[uid] = (unreadCounts[uid] ?? 0) + 1;
    tx.update(convoRef, {
      lastMessage: privateText ? "👁 Message" : text.slice(0, 500), lastMessageAt: now, lastSenderId: input.senderId,
      lastMessageSeenBy: [], unreadCounts,
      ...(Array.isArray(convo?.hiddenFor) && convo!.hiddenFor.length ? { hiddenFor: [] } : {}),
      ...(convo?.archivedBy ? { archivedBy: {} } : {}),
    });
    return { recipients, conversation: convo ?? {}, createdAt: now };
  });
}

/** Phone pushes for a server-written DM, same dispatch ids and mute rules as the client path. */
export async function pushDelivered(input: Delivery, delivered: NonNullable<Awaited<ReturnType<typeof deliverDM>>>) {
  try {
    const { sendNativePush } = await import("./nativePush");
    const convo = delivered.conversation as { type?: string; name?: string; participantNames?: Record<string, string>; mutedBy?: Record<string, { until?: string }> };
    const name = String(convo.participantNames?.[input.senderId] ?? "New message");
    const title = (convo.type === "group" ? `${name} · ${String(convo.name || "Group")}` : name).slice(0, 120);
    const message = input.viewSettings ? "Private message" : input.text.trim().slice(0, 120);
    await Promise.all(delivered.recipients.map(async (uid) => {
      const mute = convo.mutedBy?.[uid];
      if (mute && (mute.until === "forever" || Date.parse(String(mute.until)) > Date.now())) return;
      await sendNativePush({
        targetUid: uid, type: "NEW_MESSAGE", title, message, conversationId: input.conversationId,
        url: "/messages?open=" + encodeURIComponent(input.conversationId),
        dispatchId: "dm:" + uid + ":" + input.conversationId + ":" + input.messageId,
      }).catch(() => {});
    }));
  } catch (error) {
    console.error("[dm push]", String((error as { code?: string })?.code ?? "failed"));
  }
}

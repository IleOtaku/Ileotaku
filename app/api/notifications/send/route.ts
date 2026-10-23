import { sendNativePush } from '@/lib/server/nativePush';
import { createHash } from "node:crypto";
import { getMessaging } from "firebase-admin/messaging";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
const LIMIT_MS = 5 * 60 * 1000;
const validId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,160}$/.test(v);

function appUrl(raw: unknown): string {
  const source = typeof raw === "string" ? raw : "/";
  const resolved = new URL(source, "https://ileotaku.com");
  if (resolved.origin !== "https://ileotaku.com") return "https://ileotaku.com";
  return resolved.toString();
}

/** Authenticated, recipient-scoped FCM dispatch.
 * Previously ANY visitor could send arbitrary FCM pushes with a known token.
 * Now the request must prove a fresh persisted notification, a recent DM in
 * which the caller actually participated, or a Super Admin announcement.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const { targetUid, token, notificationId, conversationId, messageId } = body;
    const native = body.native === true;
    if (messageId !== undefined && !validId(messageId)) throw new HttpError(400, 'Invalid message.');
    if (!validId(targetUid) || (!native && (typeof token !== "string" || token.length < 20 || token.length > 4096)))
      throw new HttpError(400, "Invalid recipient or device token.");
    const db = adminDb();
    const userSnap = await db.collection("users").doc(targetUid).get();
    if (!userSnap.exists || (!native && (!Array.isArray(userSnap.data()?.fcmTokens) ||
        !userSnap.data()!.fcmTokens.includes(token))))
      throw new HttpError(403, "Device is not registered to this recipient.");

    let type = "", title = "", message = "", url = "/";
    let dispatchId = "";
    const now = Date.now();

    if (validId(notificationId)) {
      const snap = await db.collection("users").doc(targetUid).collection("notifications").doc(notificationId).get();
      if (!snap.exists) throw new HttpError(404, "Notification not found.");
      const record = snap.data()!;
      const at = Date.parse(String(record.createdAt ?? ""));
      if (!Number.isFinite(at) || now - at < -30_000 || now - at > LIMIT_MS)
        throw new HttpError(403, "Notification is outside the delivery window.");
      type = String(record.type ?? "");
      title = String(record.title ?? "");
      message = String(record.body ?? "");
      url = String(record.actionURL ?? "/");
      dispatchId = "notif:" + targetUid + ":" + notificationId;
    } else if (validId(conversationId) && body.type === "NEW_MESSAGE") {
      const convo = await db.collection("conversations").doc(conversationId).get();
      const record = convo.data();
      if (!record || !Array.isArray(record.participants) ||
          !record.participants.includes(caller.uid) || !record.participants.includes(targetUid))
        throw new HttpError(403, "Not an authorized conversation send.");
      const mute = record.mutedBy?.[targetUid];
      if (mute && (mute.until === 'forever' || Date.parse(mute.until) > now)) return Response.json({ success: true, disabled: true });
      const [callerBlock, recipientBlock] = await Promise.all([
        db.collection('users').doc(caller.uid).collection('blocked').doc(targetUid).get(),
        db.collection('users').doc(targetUid).collection('blocked').doc(caller.uid).get(),
      ]);
      if (callerBlock.exists || recipientBlock.exists || userSnap.data()?.isBanned || userSnap.data()?.isDeleted) return Response.json({ success: true, disabled: true });
      // Prove this exact message: a quick reply or a second send must not invalidate a pending push.
      const stored = validId(messageId) ? await convo.ref.collection('messages').doc(messageId).get() : null;
      const persisted = stored?.data();
      if (stored && (!persisted || persisted.senderId !== caller.uid)) throw new HttpError(403, 'Not an authorized message.');
      if (persisted && (persisted.isDeleted || persisted.deletedFor?.includes(targetUid) || (persisted.expiresAt && Date.parse(persisted.expiresAt) <= now))) return Response.json({ success: true, disabled: true });
      if (!stored && record.lastSenderId !== caller.uid) throw new HttpError(403, 'Not an authorized conversation send.');
      const at = Date.parse(String(persisted?.createdAt ?? record.lastMessageAt ?? ""));
      if (!Number.isFinite(at) || now - at < -30_000 || now - at > LIMIT_MS)
        throw new HttpError(403, "The message is outside the delivery window.");
      type = "NEW_MESSAGE";
      const senderName = String(record.participantNames?.[caller.uid] ?? 'New message');
      title = (record.type === 'group' ? senderName + ' · ' + String(record.name || 'Group') : senderName).slice(0, 120);
      message = persisted ? String(persisted.viewSettings?.mode && persisted.viewSettings.mode !== 'unlimited' ? 'Private message' : persisted.text || 'New attachment').slice(0, 120) : String(record.lastMessage ?? 'New message').slice(0, 120);
      url = '/messages?open=' + encodeURIComponent(conversationId);
      dispatchId = 'dm:' + targetUid + ':' + conversationId + ':' + (stored ? messageId : String(record.lastMessageAt));
    } else if (caller.isSuperAdmin && body.type === "ANNOUNCEMENT") {
      type = "ANNOUNCEMENT";
      title = String(body.title ?? "").slice(0, 120);
      message = String(body.body ?? "").slice(0, 500);
      url = "/";
      if (!title) throw new HttpError(400, "An announcement requires a title.");
      // Admin-triggered announcements are intentionally not idempotent by title;
      // each send represents a distinct administrative event.
      dispatchId = "admin:" + targetUid + ":" + createHash("sha256").update(caller.uid).update(":").update(title).update(":").update(String(now)).digest("hex");
    } else {
      throw new HttpError(403, "A stored notification or recent authorized DM is required.");
    }

    if (!title || title.length > 120 || message.length > 1000)
      throw new HttpError(400, "Invalid notification content.");
    if (native) {
      const keys: Record<string, string> = { NEW_CHAPTER: 'newChapterFollowedCreator', COMMENT_REPLY: 'commentReply', NEW_FOLLOWER: 'newFollower', GROUP_MENTION: 'mention', WORK_APPROVED: 'workApprovedRejected', WORK_REJECTED: 'workApprovedRejected', COINS_RECEIVED: 'tipReceived', ANNOUNCEMENT: 'announcements', PROFILE_VISIT: 'profileVisit', POST_LIKE: 'postLike' };
      if (keys[type] && userSnap.data()?.notificationPreferences?.[keys[type]] === false) return Response.json({ success: true, disabled: true });
      return sendNativePush({ targetUid, type, title, message, url, dispatchId, ...(validId(conversationId) ? { conversationId } : {}) });
    }
    const id = createHash("sha256").update(dispatchId).update("\0").update(token as string).digest("hex");
    const marker = db.collection("pushDispatches").doc(id);
    try {
      await marker.create({ targetUid, kind: type, createdAt: new Date(now).toISOString() });
    } catch (error) {
      if ((error as { code?: number }).code === 6)
        return Response.json({ success: true, alreadySent: true });
      throw error;
    }

    try {
      await getMessaging().send({
        token: token as string,
        notification: { title, body: message },
        data: { url, type },
        android: { priority: 'high' as const, ttl: type === 'INCOMING_CALL' ? 60000 : 86400000 },
        webpush: {
          fcmOptions: { link: appUrl(url) },
          notification: { icon: "/icons/icon-192.png", badge: "/icons/icon-72.png" },
        },
      });
      return Response.json({ success: true });
    } catch (error) {
      // A rejected FCM send must not permanently suppress all retries for
      // this notification. The marker is only durable after successful send.
      await marker.delete().catch(() => {});
      const code = (error as { code?: string }).code;
      const notRegistered = code === "messaging/registration-token-not-registered" ||
        code === "messaging/invalid-registration-token" || code === "messaging/invalid-argument";
      console.error("[push dispatch]", code ?? "unknown");
      return Response.json({ success: false, notRegistered }, { status: notRegistered ? 410 : 500 });
    }
  });
}


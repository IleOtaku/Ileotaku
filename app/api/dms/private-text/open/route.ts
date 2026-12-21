import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { privateTextRef, validDmId } from "@/lib/server/dmDelivery";
import { detectClient } from "@/lib/server/usageMetrics";
import { privateViewAllowed, privateViewExpiry, validPrivateSettings } from "@/lib/privateViewPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const VIEW_ONCE_APP_ONLY = "View-once messages open only in the IleOtaku app.";

/** Reveals a view-once text under the same rules as private photos: one receipt per viewer,
 * timers from the first open, shared view limits and once-a-day access. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const fromApp = detectClient(request.headers.get("user-agent"), request.headers.get("x-ileotaku-client")) === "app";
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (!validDmId(body.conversationId) || !validDmId(body.messageId)) throw new HttpError(400, "Invalid message.");
    const db = adminDb(), convoRef = db.collection("conversations").doc(body.conversationId);
    const msgRef = convoRef.collection("messages").doc(body.messageId), textRef = privateTextRef(db, body.conversationId, body.messageId);
    const receipt = msgRef.collection("privateViewReceipts").doc(caller.uid);
    const result = await db.runTransaction(async (tx) => {
      const [conversation, latest, stored, viewed] = await Promise.all([tx.get(convoRef), tx.get(msgRef), tx.get(textRef), tx.get(receipt)]);
      const participants: string[] = conversation.data()?.participants ?? [];
      if (!conversation.exists || !participants.includes(caller.uid)) throw new HttpError(403, "Not a participant.");
      const message = latest.data(), settings = message?.viewSettings;
      if (!latest.exists || !message || message.privateText !== true || message.isDeleted || message.deletedFor?.includes(caller.uid) || !validPrivateSettings(settings))
        throw new HttpError(404, "This message is unavailable.");
      // The website can't stop screenshots, so a view-once message only opens in the app.
      if (settings.mode === "view_once" && message.senderId !== caller.uid && !fromApp) throw new HttpError(403, VIEW_ONCE_APP_ONLY);
      const words = stored.data();
      if (!stored.exists || words?.senderId !== message.senderId || typeof words?.text !== "string")
        throw new HttpError(410, "This message has expired.");
      const now = Date.now(), isSender = message.senderId === caller.uid;
      const conversationExpiry = !message.isKept && message.expiresAt ? Date.parse(message.expiresAt) : Infinity;
      const expiresAt = Math.min(privateViewExpiry(settings, now), conversationExpiry);
      if (now >= expiresAt || Number.isNaN(expiresAt) || (!isSender && !privateViewAllowed(settings, caller.uid, viewed.data()?.viewedAt, now)))
        throw new HttpError(410, "This message has expired or its view limit was reached.");
      if (!isSender) {
        const stamp = new Date(now).toISOString();
        if (viewed.exists) tx.update(receipt, { viewedAt: stamp });
        else tx.create(receipt, { viewerUid: caller.uid, viewedAt: stamp, conversationId: body.conversationId });
        const count = (settings.viewCount || 0) + 1;
        tx.update(msgRef, {
          "viewSettings.viewCount": FieldValue.increment(1),
          "viewSettings.viewedBy": FieldValue.arrayUnion({ uid: caller.uid, viewedAt: stamp }),
          ...(!settings.firstOpenedAt ? { "viewSettings.firstOpenedAt": stamp } : {}),
          ...(settings.mode === "timed" ? { "viewSettings.expiresAt": new Date(expiresAt).toISOString() } : {}),
        });
        // Nobody can read it again: forget the words entirely.
        const everyoneViewed = settings.mode === "view_once" && participants.filter((uid) => uid !== message.senderId).every((uid) => uid === caller.uid || ((message.viewSettings?.viewedBy ?? []) as Array<{ uid?: string }>).some((v) => v.uid === uid));
        if (everyoneViewed || (settings.mode === "multi_view" && count >= (settings.maxViews ?? 1))) tx.delete(textRef);
      }
      return { text: words.text as string, expiresAt };
    });
    return Response.json({ text: result.text, ...(Number.isFinite(result.expiresAt) ? { expiresAt: new Date(result.expiresAt).toISOString() } : {}) },
      { headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" } });
  });
}

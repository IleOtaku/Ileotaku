import "server-only";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { MAX_DM_TEXT, privateTextRef, validDmId } from "@/lib/server/dmDelivery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Keeps a view-once text where no client can read it. The app calls this first, then writes the
 * message itself with `privateText: true` and empty text under the same message id. Recipients
 * read the words only through /api/dms/private-text/open, which enforces the view rule.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!validDmId(body.conversationId) || !validDmId(body.messageId)) throw new HttpError(400, "Invalid message.");
    if (!text || text.length > MAX_DM_TEXT) throw new HttpError(400, "Messages can contain 1 to 10,000 characters.");
    const db = adminDb(), convo = db.collection("conversations").doc(body.conversationId);
    const ref = privateTextRef(db, body.conversationId, body.messageId);
    await db.runTransaction(async (tx) => {
      const [conversation, stored, message] = await Promise.all([tx.get(convo), tx.get(ref), tx.get(convo.collection("messages").doc(body.messageId as string))]);
      if (!conversation.exists || !conversation.data()?.participants?.includes(caller.uid)) throw new HttpError(403, "Not a participant.");
      if (stored.exists && stored.data()?.senderId !== caller.uid) throw new HttpError(409, "This message id is taken.");
      // Once the message exists its words are fixed: a retry may repeat them, never change them.
      if (message.exists && (message.data()?.senderId !== caller.uid || !stored.exists || stored.data()?.text !== text))
        throw new HttpError(409, "This message was already sent.");
      if (!stored.exists) tx.create(ref, { conversationId: body.conversationId, messageId: body.messageId, senderId: caller.uid, text, createdAt: new Date().toISOString() });
    });
    return Response.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  });
}

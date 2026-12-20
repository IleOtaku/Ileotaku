import "server-only";
import { createHash } from "node:crypto";
import { adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { deliverDM, MAX_DM_TEXT, pushDelivered, validDmId } from "@/lib/server/dmDelivery";
import { verifyReplyToken } from "@/lib/server/replyTokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Reply and Mark as read from a phone notification. The signed pass in the push stands in for a
 * sign-in: it names one person and one conversation and expires. deliverDM applies every check a
 * normal send does (membership, account standing, blocks, the opener rule).
 */
export async function POST(request: Request) {
  return handle(async () => {
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const pass = verifyReplyToken(body.token);
    if (!pass || !validDmId(pass.c)) throw new HttpError(401, "Open the chat to reply.");
    if (typeof body.key !== "string" || !/^[a-f0-9]{16,64}$/.test(body.key)) throw new HttpError(400, "Invalid reply.");
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (text.length > MAX_DM_TEXT) throw new HttpError(400, "Messages can contain up to 10,000 characters.");
    const db = adminDb(), convo = db.collection("conversations").doc(pass.c);
    let sent = false;
    if (text) {
      // The same notification and text always give the same id, so a retried request sends once.
      const messageId = "nr-" + createHash("sha256").update(pass.u + ":" + body.key).digest("hex").slice(0, 40);
      const delivery = { conversationId: pass.c, senderId: pass.u, messageId, text };
      const delivered = await deliverDM(db, delivery);
      if (delivered) await pushDelivered(delivery, delivered);
      sent = !!delivered;
    } else {
      const snap = await convo.get();
      if (!snap.exists || !snap.data()?.participants?.includes(pass.u)) throw new HttpError(403, "This conversation is no longer available.");
    }
    // Replying means you've read it.
    await convo.update({ [`unreadCounts.${pass.u}`]: 0 });
    return Response.json({ ok: true, sent });
  });
}

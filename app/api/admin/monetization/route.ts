import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { monetizationRef, monetizationStatus } from "@/lib/server/monetization";
import { NoticeOutbox } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";

/** Super admin: GET ?uid= → a creator's checklist; POST { targetUid, action: grant|revoke, reason }.
 * Grant skips the audience thresholds (founding creators, publishers signed off-platform); it
 * still needs a creator/publisher account. Revoking stops future earning; money already earned is
 * kept and paid as normal. */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "super");
    const uid = new URL(request.url).searchParams.get("uid") ?? "";
    if (!/^[\w-]{1,128}$/.test(uid)) throw new HttpError(400, "Choose an account.");
    const db = adminDb();
    const snap = await db.collection("users").doc(uid).get();
    if (!snap.exists) throw new HttpError(404, "Account not found.");
    const status = await monetizationStatus(db, uid, snap.data()!);
    return Response.json({ active: status.active, eligible: status.eligible, revoked: status.revoked, checks: status.checks, record: status.record });
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "super");
    const { targetUid, action, reason } = (await request.json().catch(() => ({}))) as { targetUid?: unknown; action?: unknown; reason?: unknown };
    if (typeof targetUid !== "string" || !/^[\w-]{1,128}$/.test(targetUid) || !["grant", "revoke"].includes(String(action)))
      throw new HttpError(400, "Choose a valid account and action.");
    if (typeof reason !== "string" || reason.trim().length < 10 || reason.length > 500)
      throw new HttpError(400, "Add a reason between 10 and 500 characters.");
    if (targetUid === caller.uid) throw new HttpError(403, "You can't change your own monetisation.");
    const db = adminDb();
    const userRef = db.collection("users").doc(targetUid);
    const now = new Date().toISOString();
    const notices = new NoticeOutbox();
    await db.runTransaction(async (tx) => {
      notices.reset();
      const [user, record] = await Promise.all([tx.get(userRef), tx.get(monetizationRef(db, targetUid))]);
      if (!user.exists) throw new HttpError(404, "Account not found.");
      const p = user.data()!;
      if (action === "grant" && p.isCreator !== true && p.isPublisher !== true)
        throw new HttpError(400, "Only creator or publisher accounts can be monetised.");
      const grant = action === "grant";
      tx.set(monetizationRef(db, targetUid), {
        status: grant ? "active" : "revoked", ...(grant ? { since: now } : { revokedAt: now }),
        grantedBy: caller.uid, reason: reason.trim(), updatedAt: now,
      }, { merge: true });
      tx.update(userRef, { monetized: grant, monetizedAt: grant ? now : null });
      tx.set(db.collection("monetizationAudit").doc(), {
        targetUid, actorUid: caller.uid, action, reason: reason.trim(), previous: record.exists ? record.data()?.status ?? null : null, timestamp: now,
      });
      notices.write(tx, userRef, {
        uid: targetUid, type: "MODERATION_ACTION",
        title: grant ? "Monetisation is on" : "Monetisation paused",
        body: grant
          ? "You can now price chapters after chapter 5, receive tips and earn from Platinum. " + reason.trim()
          : "Your work is free to read and you can't receive tips for now. Money you already earned is kept. " + reason.trim(),
        actionURL: "/creator", isRead: false, createdAt: now,
      });
    });
    await notices.flush();
    return Response.json({ success: true, active: action === "grant" });
  });
}

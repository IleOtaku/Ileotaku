import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

/** Atomic ownership transfer acceptance, validating both parties and current owner. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = (await request.json().catch(() => ({}))) as { requestId?: string; accept?: boolean };
    if (typeof body.requestId !== "string" || !/^[A-Za-z0-9_-]{1,150}$/.test(body.requestId) ||
        typeof body.accept !== "boolean") throw new HttpError(400, "Invalid transfer request.");
    if (body.accept && caller.profile.creatorAccessRevoked === true) throw new HttpError(403, "Creator access was removed. Contact support to appeal.");
    const db = adminDb();
    const transfer = db.collection("ownershipTransfers").doc(body.requestId);
    const result = await db.runTransaction(async tx => {
      const original = await tx.get(transfer);
      if (!original.exists || original.data()?.status !== "pending")
        throw new HttpError(409, "This ownership transfer is no longer pending.");
      const data = original.data()!;
      if (data.toUid !== caller.uid || typeof data.workId !== "string" ||
        !/^[A-Za-z0-9_-]{1,150}$/.test(data.workId))
        throw new HttpError(403, "This transfer was not offered to you.");
      const workRef = db.collection("creatorWorks").doc(data.workId);
      const publishedRef = db.collection("publishedSeries").doc(data.workId);
      const [work, pub] = await Promise.all([tx.get(workRef), tx.get(publishedRef)]);
      if (!work.exists || work.data()?.creatorId !== data.fromUid ||
        (pub.exists && pub.data()?.authorId !== data.fromUid))
        throw new HttpError(409, "Original owner has changed. This transfer is invalid.");

      const now = new Date().toISOString();
      if (!body.accept) {
        tx.update(transfer, { status: "declined", respondedAt: now });
        return { success: true, accepted: false };
      }
      const p = caller.profile;
      const authorPatch = {
        authorId: caller.uid,
        authorName: typeof p.displayName === "string" ? p.displayName : data.toHandle,
        authorHandle: typeof p.handle === "string" ? p.handle : data.toHandle,
        ...(typeof p.photoURL === "string" ? { authorPhotoURL: p.photoURL } : {}),
      };
      tx.update(workRef, { creatorId: caller.uid, ...authorPatch });
      if (pub.exists) tx.update(publishedRef, authorPatch);
      tx.update(transfer, { status: "accepted", respondedAt: now });
      return { success: true, accepted: true, fromUid: data.fromUid,
        toHandle: data.toHandle, workTitle: data.workTitle };
    });
    return Response.json(result);
  });
}

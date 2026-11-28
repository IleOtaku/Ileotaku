import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { earnsMoney } from "@/lib/server/creatorLedger";
import { hasPaidPlatinum, PLATINUM_READ_RECEIPTS, readReceiptId } from "@/lib/server/platinumPool";
import { periodKeyOf } from "@/lib/earningsConfig";

export const dynamic = "force-dynamic";

/**
 * POST { workId, chapterId } — records that a paying Platinum member opened a creator chapter.
 *
 * This is the ONLY input to the Platinum creator pool. Unlike the browser-written reading history
 * it replaces, a receipt is written by the server after checking: the caller's paid Platinum is
 * active now (snapshotted at read time), the chapter is a real published creator chapter, the
 * reader is not its author, and the author can earn. The receipt id is
 * {period}_{reader}_{work}_{chapter}, so re-opening a chapter in the same month counts once.
 * Because the pool is user-centric, a receipt can only ever direct the reader's own fee.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const body = (await request.json().catch(() => ({}))) as { workId?: unknown; chapterId?: unknown };
    const workId = typeof body.workId === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(body.workId) ? body.workId : "";
    const chapterId = typeof body.chapterId === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(body.chapterId) ? body.chapterId : "";
    if (!workId || !chapterId) throw new HttpError(400, "Invalid chapter.");

    const now = new Date();
    if (!hasPaidPlatinum(caller.profile, now.getTime())) {
      return Response.json({ success: true, counted: false, reason: "not_platinum" });
    }

    const db = adminDb();
    const [workSnap, chapterSnap] = await Promise.all([
      db.collection("publishedSeries").doc(workId).get(),
      db.collection("series").doc(workId).collection("chapters").doc(chapterId).get(),
    ]);
    const work = workSnap.data();
    if (!work || work.isHidden === true || work.isClassic === true ||
        (work.source !== "creator" && work.source !== "african") ||
        !chapterSnap.exists || chapterSnap.data()?.status === "draft") {
      return Response.json({ success: true, counted: false, reason: "not_creator_chapter" });
    }
    const creatorUid = typeof work.authorId === "string" ? work.authorId : "";
    if (!creatorUid || creatorUid === caller.uid) {
      return Response.json({ success: true, counted: false, reason: "own_or_unowned_work" });
    }
    const author = (await db.collection("users").doc(creatorUid).get()).data();
    if (!earnsMoney(author)) return Response.json({ success: true, counted: false, reason: "creator_not_eligible" });

    const period = periodKeyOf(now);
    const receiptRef = db.collection(PLATINUM_READ_RECEIPTS).doc(readReceiptId(period, caller.uid, workId, chapterId));
    const created = await db.runTransaction(async (tx) => {
      if ((await tx.get(receiptRef)).exists) return false;
      tx.create(receiptRef, {
        period,
        readerUid: caller.uid,
        creatorUid,
        workId,
        chapterId,
        platinumUntilAtRead: caller.profile.platinumUntil ?? null,
        serverVerified: true,
        createdAt: now.toISOString(),
      });
      return true;
    });
    return Response.json({ success: true, counted: true, duplicate: !created });
  });
}

import { shouldCheckViewerToken } from "@/lib/chapterIndexAccess";
import { createHash } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

function id(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(value);
}
async function optionalUid(request: Request): Promise<string | null> {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return null;
  try {
    adminDb();
    return (await getAuth().verifyIdToken(token)).uid;
  } catch { throw new HttpError(401, "Sign in again."); }
}
function canCharge(author: FirebaseFirestore.DocumentData | undefined): boolean {
  return !!author && (author.isFounder === true || author.isAdmin === true ||
    (author.isVerified === true && ["creator", "publisher"].includes(author.verifiedType)));
}
/** Founder/admin Platinum is complimentary and unlimited. Paying members unlock chapters with
 * their monthly Platinum credits (app/api/chapters/unlock), which writes the same unlock record a
 * coin unlock does, so they're covered by the `unlocked` check below. */
function complimentaryAccess(profile: FirebaseFirestore.DocumentData | undefined): boolean {
  return !!profile && (profile.isFounder === true || profile.isAdmin === true);
}
function chapterIsFree(
  work: FirebaseFirestore.DocumentData,
  chapter: FirebaseFirestore.DocumentData,
  author: FirebaseFirestore.DocumentData | undefined,
): boolean {
  return work.isClassic === true || work.source === "public_domain" || work.source === "open_license" ||
    chapter.chapterNumber <= 5 || work.pricingMode === "free" || (work.pricingMode !== "fixed" && !canCharge(author)) ||
    !Number.isInteger(work.pricingMode === "fixed" ? work.fixedChapterPrice : chapter.coinPrice) ||
    (work.pricingMode === "fixed" ? work.fixedChapterPrice : chapter.coinPrice) < 1 ||
    (work.pricingMode === "fixed" ? work.fixedChapterPrice : chapter.coinPrice) > 15;
}

/** Public chapter index is metadata-only; never send content or raw page URLs. */
export async function GET(request: Request) {
  return handle(async () => {
    const u = new URL(request.url);
    const workId = u.searchParams.get("workId");
    if (!id(workId)) throw new HttpError(400, "Invalid work.");
    const chapterId = u.searchParams.get("chapterId");
    if (chapterId !== null && !id(chapterId)) throw new HttpError(400, "Invalid chapter.");
    const db = adminDb();
    const workSnap = await db.collection("publishedSeries").doc(workId).get();
    if (!workSnap.exists || workSnap.data()?.isHidden === true) throw new HttpError(404, "Work not found.");
    const work = workSnap.data()!;
    // The published chapter index contains metadata only, with no text or paid
    // page URLs. Public, non-R-rated indexes must not depend on a signed-in
    // session: browsers may send an expired Firebase token, and validating it
    // previously turned an otherwise public listing into HTTP 401.
    // Full chapter content and R-rated indexes still authenticate normally.
    const uid = shouldCheckViewerToken(chapterId, work.ageRating)
      ? await optionalUid(request) : null;
    // UI age filters are not an access-control boundary. Apply the same
    // explicit adult gate before returning either metadata or full text.
    if (work.ageRating === "R") {
      const viewer = uid ? await db.collection("users").doc(uid).get() : null;
      if (!viewer?.exists || viewer.data()?.isAdult !== true)
        throw new HttpError(403, "This work is restricted to age-verified adults.");
    }

    if (chapterId === null) {
      const chapters = await db.collection("series").doc(workId).collection("chapters")
        .orderBy("chapterNumber", "asc").limit(1000).get();
      const list = chapters.docs
        .filter(d => d.data().status !== "draft")
        .map(d => {
          const c = d.data();
          return {
            id: d.id, chapterNumber: c.chapterNumber, title: c.title ?? "",
            // The first five chapters are free under every chapter-pricing
            // mode, and public-domain/open-license works are always free.
            coinPrice: c.chapterNumber <= 5 || work.isClassic === true ||
              work.source === "public_domain" || work.source === "open_license" ||
              work.pricingMode === "free" ? 0 : work.pricingMode === "fixed"
              ? work.fixedChapterPrice
              : (Number.isInteger(c.coinPrice) ? c.coinPrice : 0),
            status: "published", publishedAt: c.publishedAt ?? "",
            wordCount: c.wordCount ?? 0, estimatedReadTime: c.estimatedReadTime ?? 0,
            readCount: c.readCount ?? 0,
            images: [], // Metadata is never allowed to contain the media URLs.
          };
        });
      return Response.json({ chapters: list }, { headers: { "Cache-Control": "no-store" } });
    }

    const doc = await db.collection("series").doc(workId).collection("chapters").doc(chapterId).get();
    if (!doc.exists || doc.data()?.status === "draft") throw new HttpError(404, "Chapter not found.");
    const chapter = doc.data()!;
    const authorId = typeof work.authorId === "string" ? work.authorId : "";
    const authorSnap = authorId ? await db.collection("users").doc(authorId).get() : null;
    const author = authorSnap?.exists ? authorSnap.data() : undefined;
    const isFree = chapterIsFree(work, chapter, author);
    // Even free chapters get a receipt, if the viewer is signed in.
    // The reward engine counts only distinct server-delivered chapter IDs.
    if (!isFree) {
      if (!uid) throw new HttpError(401, "Sign in to unlock this chapter.");
      const readerSnap = await db.collection("users").doc(uid).get();
      const reader = readerSnap.exists ? readerSnap.data() : undefined;
      if (!reader || reader.isBanned === true) throw new HttpError(403, "Access denied.");
      const unlocked = await Promise.all([
        db.collection("users").doc(uid).collection("unlocked").doc(chapterId).get(),
        db.collection("users").doc(uid).collection("unlocked").doc(`creator:${workId}:${chapterId}`).get(),
      ]);
      if (uid !== authorId && !complimentaryAccess(reader) &&
        !unlocked.some(s => s.exists)) throw new HttpError(402, "Unlock this chapter to continue.");
    }
    if (uid) {
      const receiptId = createHash("sha256").update(workId).update("\0").update(chapterId).digest("hex");
      const now = new Date();
      const receiptRef = db.collection("users").doc(uid).collection("chapterReceipts").doc(receiptId);
      try {
        await receiptRef.create({
          workId, chapterId, month: now.toISOString().slice(0, 7),
          deliveredAt: now.toISOString(), lastDeliveredAt: now.toISOString(),
        });
      } catch (error) {
        if ((error as { code?: number }).code === 6) {
          // Keep a single immutable *first* receipt for distinct-chapter
          // milestones, but update the last *server-authorized* delivery.
          // Otherwise rereading chapter 1 tomorrow never counts as reading
          // today, and daily streaks quietly become impossible to maintain.
          await receiptRef.update({ lastDeliveredAt: now.toISOString() }).catch(e =>
            console.error("[chapter reread receipt]", e));
        } else {
          // Receipt bookkeeping must not block an authorized chapter read.
          console.error("[chapter receipt]", error);
        }
      }
    }
    return Response.json({
      id: doc.id, images: Array.isArray(chapter.images) ? chapter.images : [],
      content: typeof chapter.content === "string" ? chapter.content : "",
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

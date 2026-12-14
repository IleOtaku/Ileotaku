import { shouldCheckViewerToken } from "@/lib/chapterIndexAccess";
import { canSeeExplicit } from "@/lib/agePolicy";
import { createHash } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { chapterPrice } from "@/lib/chapterPricing";
import { earlyAccessUntilMs, inEarlyAccess, platinumActiveNow } from "@/lib/earlyAccess";
import { countAudience, profileWithMonetization } from "@/lib/server/monetization";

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
/** Founder/admin Platinum is complimentary and unlimited. Paying members unlock chapters with
 * their monthly Platinum credits (app/api/chapters/unlock), which writes the same unlock record a
 * coin unlock does, so they're covered by the `unlocked` check below. */
function complimentaryAccess(profile: FirebaseFirestore.DocumentData | undefined): boolean {
  return !!profile && (profile.isFounder === true || profile.isAdmin === true);
}
/** Free unless the author is monetised and the chapter has a valid price (lib/chapterPricing.ts). */
function chapterIsFree(
  work: FirebaseFirestore.DocumentData,
  chapter: FirebaseFirestore.DocumentData,
  author: FirebaseFirestore.DocumentData | null | undefined,
): boolean {
  return chapterPrice(work, chapter, author) === 0;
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
      // Admin-checked ID plus the reader's own opt-in (lib/agePolicy.ts), same as firestore.rules.
      if (!viewer?.exists || !canSeeExplicit(viewer.data()))
        throw new HttpError(403, "This work is for ID-verified adults who have turned on explicit content.");
    }

    if (chapterId === null) {
      const indexAuthorId = typeof work.authorId === "string" ? work.authorId : "";
      const [chapters, indexAuthorSnap] = await Promise.all([
        db.collection("series").doc(workId).collection("chapters").orderBy("chapterNumber", "asc").limit(1000).get(),
        indexAuthorId ? db.collection("users").doc(indexAuthorId).get() : Promise.resolve(null),
      ]);
      // Prices shown are prices charged: 0 when the author isn't monetised.
      const indexAuthor = indexAuthorSnap?.exists
        ? await profileWithMonetization(db, indexAuthorId, indexAuthorSnap.data()) : null;
      const list = chapters.docs
        .filter(d => d.data().status !== "draft")
        .map(d => {
          const c = d.data();
          return {
            id: d.id, chapterNumber: c.chapterNumber, title: c.title ?? "",
            // The first five chapters are always free; so is everything by an author who isn't
            // monetised, and public-domain/open-license works.
            coinPrice: chapterPrice(work, c, indexAuthor),
            status: "published", publishedAt: c.publishedAt ?? "",
            wordCount: c.wordCount ?? 0, estimatedReadTime: c.estimatedReadTime ?? 0,
            readCount: c.readCount ?? 0,
            ...(inEarlyAccess(c) ? { earlyAccessUntil: new Date(earlyAccessUntilMs(c.earlyAccessUntil)).toISOString() } : {}),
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
    const author = authorSnap?.exists ? await profileWithMonetization(db, authorId, authorSnap.data()) : null;
    const isFree = chapterIsFree(work, chapter, author);
    // Platinum early access (lib/earlyAccess.ts): members and the author read it now, everyone
    // else once the window ends. Checked before the price, so a free early chapter is gated too.
    if (inEarlyAccess(chapter) && uid !== authorId) {
      const until = earlyAccessUntilMs(chapter.earlyAccessUntil);
      const viewer = uid ? (await db.collection("users").doc(uid).get()).data() : undefined;
      if (!platinumActiveNow(viewer)) {
        return Response.json({
          success: false, earlyAccess: true, earlyAccessUntil: new Date(until).toISOString(),
          message: "Platinum members are reading this chapter early. It opens for everyone on " + new Date(until).toUTCString() + ".",
        }, { status: 403, headers: { "Cache-Control": "no-store" } });
      }
    }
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
        // A first read by someone else counts toward the author's monetisation audience.
        if (uid !== authorId) await countAudience(db, authorId, uid, "chapter");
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

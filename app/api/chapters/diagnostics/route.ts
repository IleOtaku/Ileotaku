import { getAuth } from "firebase-admin/auth";
import { adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

/**
 * Read-only, author/admin-only chapter inventory. Do not reveal story text,
 * paid media URLs or draft metadata to public visitors.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const workId = new URL(request.url).searchParams.get("workId");
    if (!workId || !/^[a-zA-Z0-9_-]{1,160}$/.test(workId))
      throw new HttpError(400, "Invalid book ID.");

    const header = request.headers.get("authorization") || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) throw new HttpError(401, "Sign in to inspect your chapters.");

    const db = adminDb();
    const uid = await getAuth().verifyIdToken(token).then(c => c.uid)
      .catch(() => { throw new HttpError(401, "Please sign in again."); });
    const [workSnap, viewerSnap, creatorSnap] = await Promise.all([
      db.collection("publishedSeries").doc(workId).get(),
      db.collection("users").doc(uid).get(),
      db.collection("creatorWorks").doc(workId).get(),
    ]);
    if (!workSnap.exists) throw new HttpError(404, "Published book not found.");
    const work = workSnap.data()!;
    const viewer = viewerSnap.data() ?? {};
    if (work.authorId !== uid && viewer.isAdmin !== true)
      throw new HttpError(403, "Only the author or an administrator can diagnose chapters.");

    const chapters = await db.collection("series").doc(workId).collection("chapters")
      .select("chapterNumber", "status", "title").limit(1000).get();
    const counts = { published: 0, draft: 0, other: 0 };
    for (const c of chapters.docs) {
      const status = c.data().status;
      if (status === "draft") counts.draft++;
      else if (status === "published" || status == null) counts.published++;
      else counts.other++;
    }
    return Response.json({
      workId,
      bookTitle: work.title || "Untitled",
      reportedPublishedCount: Number(work.chapterCount || 0),
      creatorWorkReportedCount: Number(creatorSnap.data()?.chapterCount || 0),
      storedChapterDocuments: chapters.size,
      truncated: chapters.size === 1000,
      ...counts,
      mismatch: Number(work.chapterCount || 0) !== counts.published,
      explanation: chapters.size === 0
        ? "No chapter documents found under series/{workId}/chapters. Check the original creator data or backups before editing counters."
        : counts.published === 0
          ? "Stored chapters are drafts or have non-published statuses."
          : "Chapter documents exist. If the public page is empty, check /api/chapters/content, server Firebase permissions and age restrictions.",
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

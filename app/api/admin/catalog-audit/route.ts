import { authenticate, adminDb, handle } from "@/lib/server/firebaseAdmin";
export const dynamic = "force-dynamic";

/** Read-only catalog import audit for signed-in administrators. No credentials or book text exposed. */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.isAdmin !== true) return Response.json({ error: "Admin required" }, { status: 403 });
    const db = adminDb();
    const [classics, comics, total] = await Promise.all([
      db.collection("publishedSeries").where("isClassic", "==", true).count().get(),
      db.collection("publishedSeries").where("source", "==", "open_license").count().get(),
      db.collection("publishedSeries").count().get(),
    ]);
    return Response.json({
      classicsImported: classics.data().count,
      openLicensedComicsImported: comics.data().count,
      totalPublishedSeries: total.data().count,
      note: "Zero means no matching publishedSeries records; an importer file or dry-run does not publish content.",
    }, { headers: { "Cache-Control": "no-store" } });
  });
}

import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { ratingRollup } from "@/lib/ratingRollup";

export const dynamic = "force-dynamic";

/**
 * POST { seriesId } — recomputes a title's public rating rollup from its actual ratings and writes
 * it to `series/{id}` and `publishedSeries/{id}`.
 *
 * Previously the reader's browser computed the average and wrote it to both public documents, and
 * firestore.rules let ANY signed-in user set `averageRating`/`ratingCount` on any title — which
 * feeds Top Rated, search ranking and recommendations. Clients can no longer write those fields;
 * anyone may ask for a recompute, which is harmless because the result is derived from the truth.
 */
export async function POST(request: Request) {
  return handle(async () => {
    await authenticate(request, "user");
    const { seriesId } = (await request.json().catch(() => ({}))) as { seriesId?: unknown };
    if (typeof seriesId !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(seriesId)) throw new HttpError(400, "Invalid series.");
    const db = adminDb();
    const ratings = await db.collection("series").doc(seriesId).collection("ratings").get();
    const rollup = ratingRollup(ratings.docs.map((d) => d.data().rating));
    await db.collection("series").doc(seriesId).set(rollup, { merge: true });
    const published = db.collection("publishedSeries").doc(seriesId);
    if ((await published.get()).exists) await published.update(rollup);
    return Response.json({ success: true, ...rollup });
  });
}

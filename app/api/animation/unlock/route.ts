import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { assertNotOnHold, guardRate } from "@/lib/server/antiCheat";
import { episodeUnlockId } from "@/lib/paidMedia";
import { unlockInTx } from "@/lib/server/paidUnlock";
import { profileWithMonetization } from "@/lib/server/monetization";
import { priceOfEpisode } from "@/lib/server/paidEpisodes";
import { readPublishedEpisode } from "@/lib/server/animationAccess";

export const dynamic = "force-dynamic";

/** POST { seriesId, episodeId, method: "coins" | "credits" } → unlocks a paid episode. The price
 * always comes from the server, never the browser. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    assertNotOnHold(caller.profile);
    await guardRate(caller.uid, "unlock", "animation/unlock");
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const method = body.method === "credits" ? "credits" : "coins";
    const db = adminDb();
    // Checks it's published and the viewer is old enough before any money moves.
    const { series } = await readPublishedEpisode(db, body.seriesId, body.episodeId, caller);
    const seriesRef = series.ref;
    const episodeRef = seriesRef.collection("episodes").doc(String(body.episodeId));
    const result = await db.runTransaction(async (tx) => {
      const [seriesSnap, episodeSnap] = await Promise.all([tx.get(seriesRef), tx.get(episodeRef)]);
      if (!seriesSnap.exists || !episodeSnap.exists || episodeSnap.data()?.status !== "approved") throw new HttpError(404, "Episode not found.");
      const creatorUid = String(seriesSnap.data()?.authorId ?? "");
      const authorSnap = creatorUid ? await tx.get(db.collection("users").doc(creatorUid)) : null;
      const author = authorSnap?.exists ? await profileWithMonetization(db, creatorUid, authorSnap.data(), tx) : null;
      const price = priceOfEpisode(episodeSnap.data(), author);
      return unlockInTx(tx, db, caller, {
        kind: "episode", unlockId: episodeUnlockId(seriesSnap.id, episodeSnap.id), price, creatorUid, author,
        workId: seriesSnap.id, workTitle: String(seriesSnap.data()?.title ?? ""),
        refs: { seriesId: seriesSnap.id, episodeId: episodeSnap.id, episodeNumber: Number(episodeSnap.data()?.episodeNumber) || 0 },
      }, method);
    });
    return Response.json(result);
  });
}

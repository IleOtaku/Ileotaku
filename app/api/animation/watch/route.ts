import { platinumActiveNow } from "@/lib/earlyAccess";
import { loadAuthor, priceOfEpisode } from "@/lib/server/paidEpisodes";
import { FieldValue } from "firebase-admin/firestore";
import { countAudience } from "@/lib/server/monetization";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { idIsSafe } from "@/lib/animationCatalog";
import { allows, animationMaturity, viewerMaturity } from "@/lib/contentRatings";
export const dynamic = "force-dynamic";

/** Server-verified, once-per-viewer-per-episode-per-month watch receipt.
 * It participates in the existing Platinum creator-revenue pool without
 * paying for mere video URL exposure or using spoofable client watch counts.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const p = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (!idIsSafe(p.seriesId) || !idIsSafe(p.episodeId) || !["start", "complete"].includes(String(p.action)))
      throw new HttpError(400, "Invalid watch receipt.");
    const db = adminDb();
    const seriesRef = db.collection("animationSeries").doc(p.seriesId);
    const epRef = seriesRef.collection("episodes").doc(p.episodeId);
    const [series, ep] = await Promise.all([seriesRef.get(), epRef.get()]);
    if (!series.exists || !ep.exists || series.data()?.status !== "approved" || ep.data()?.status !== "approved")
      throw new HttpError(404, "Episode not published.");
    if (!allows(viewerMaturity(caller.profile), animationMaturity(series.data())) && caller.uid !== series.data()?.authorId)
      throw new HttpError(403, "This series is rated for adults only.");
    const authorId = String(series.data()?.authorId || "");
    const creatorSeries = series.data()?.source === "creator";
    const now = Date.now();
    const key = [caller.uid, p.seriesId, p.episodeId].join("_");
    const session = db.collection("animationWatchSessions").doc(key);
    const period = new Date(now).toISOString().slice(0, 7);
    const receipt = db.collection("animationWatchReceipts").doc(key + "_" + period);
    if (p.action === "start") {
      if (authorId === caller.uid) return Response.json({ success: true, eligible: false });
      // One play per viewer per episode per two-hour session feeds the "Popular" rail; replaying
      // inside a live session keeps it (and its start time) as it was.
      const fresh = await db.runTransaction(async tx => {
        const prior = await tx.get(session);
        if (prior.exists && prior.data()?.period === period && now < Number(prior.data()?.expiresAt)) return false;
        tx.set(session, { viewerUid: caller.uid, creatorUid: creatorSeries ? authorId : "", seriesId: p.seriesId,
          episodeId: p.episodeId, startedAt: now, period, expiresAt: now + 2 * 60 * 60 * 1000 });
        tx.update(seriesRef, { plays: FieldValue.increment(1) });
        return true;
      });
      return Response.json({ success: true, started: true, counted: fresh });
    }
    if (!creatorSeries || authorId === caller.uid)
      return Response.json({ success: true, eligible: false });
    // A paid episode already paid its animator when it was unlocked; its watches don't also draw on
    // the Platinum pool. (A priced episode whose creator lost monetisation reads free, and counts.)
    const paidEpisode = ep.data()?.protected === true && priceOfEpisode(ep.data() ?? {}, await loadAuthor(db, authorId)) > 0;
    const result = await db.runTransaction(async tx => {
      const [prior, started] = await Promise.all([tx.get(receipt), tx.get(session)]);
      if (prior.exists) return { success: true, alreadyCounted: true };
      const start = started.data();
      if (!started.exists || start?.viewerUid !== caller.uid ||
          start?.creatorUid !== authorId || start?.seriesId !== p.seriesId ||
          start?.episodeId !== p.episodeId || start?.period !== period ||
          now - Number(start.startedAt) < 20_000 || now > Number(start.expiresAt))
        throw new HttpError(400, "Watch enough of this episode before it can count.");
      const platinum = platinumActiveNow(caller.profile, now);
      tx.create(receipt, {
        viewerUid: caller.uid, creatorUid: authorId, seriesId: p.seriesId,
        episodeId: p.episodeId, period, isPlatinum: platinum && !paidEpisode, ...(paidEpisode ? { paidEpisode: true } : {}),
        completedAt: new Date(now).toISOString(), serverVerified: true,
      });
      return { success: true, counted: true, platinum };
    });
    // Finishing an episode counts the viewer once toward the animator's monetisation audience.
    if ((result as { counted?: boolean }).counted) await countAudience(db, authorId, caller.uid, "episode");
    return Response.json(result);
  });
}

import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { idIsSafe } from "@/lib/animationCatalog";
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
    const authorId = String(series.data()?.authorId || "");
    if (series.data()?.source !== "creator" || authorId === caller.uid)
      return Response.json({ success: true, eligible: false });
    const now = Date.now();
    const key = [caller.uid, p.seriesId, p.episodeId].join("_");
    const session = db.collection("animationWatchSessions").doc(key);
    const period = new Date(now).toISOString().slice(0, 7);
    const receipt = db.collection("animationWatchReceipts").doc(key + "_" + period);
    if (p.action === "start") {
      await session.set({ viewerUid: caller.uid, creatorUid: authorId, seriesId: p.seriesId,
        episodeId: p.episodeId, startedAt: now, period, expiresAt: now + 2 * 60 * 60 * 1000 });
      return Response.json({ success: true, started: true });
    }
    const result = await db.runTransaction(async tx => {
      const [prior, started] = await Promise.all([tx.get(receipt), tx.get(session)]);
      if (prior.exists) return { success: true, alreadyCounted: true };
      const start = started.data();
      if (!started.exists || start?.viewerUid !== caller.uid ||
          start?.creatorUid !== authorId || start?.seriesId !== p.seriesId ||
          start?.episodeId !== p.episodeId || start?.period !== period ||
          now - Number(start.startedAt) < 20_000 || now > Number(start.expiresAt))
        throw new HttpError(400, "Watch enough of this episode before it can count.");
      const profile = caller.profile;
      const planUntil = typeof profile.platinumUntil === "string"
        ? Date.parse(profile.platinumUntil) : 0;
      const platinum = profile.isPlatinum === true &&
        (profile.isFounder === true || profile.isAdmin === true || planUntil > now);
      tx.create(receipt, {
        viewerUid: caller.uid, creatorUid: authorId, seriesId: p.seriesId,
        episodeId: p.episodeId, period, isPlatinum: platinum,
        completedAt: new Date(now).toISOString(), serverVerified: true,
      });
      return { success: true, counted: true, platinum };
    });
    return Response.json(result);
  });
}

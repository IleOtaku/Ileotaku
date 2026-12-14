import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { rateExceeded } from "@/lib/server/antiCheat";
import { episodeUnlockId, coinsLabel } from "@/lib/paidMedia";
import { accessFor } from "@/lib/server/paidUnlock";
import { loadAuthor, priceOfEpisode, unlockedSet } from "@/lib/server/paidEpisodes";
import { readPublishedEpisode } from "@/lib/server/animationAccess";
import { cloudCredentials, signedVideoLink } from "@/lib/server/protectedVideo";

export const dynamic = "force-dynamic";

/**
 * POST { seriesId, episodeId } → a signed, expiring link for a protected episode the viewer may
 * watch: free, unlocked, their own, or complimentary (admins, founders). 402 with the price when
 * it still has to be unlocked. Each call issues a fresh link, so a player can ask again if one runs out.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = request.headers.get("authorization") ? await authenticate(request) : null;
    if (viewer && rateExceeded(`${viewer.uid}:episode-playback`, 60, 60_000)) throw new HttpError(429, "Slow down a little and try again.");
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const db = adminDb();
    const { series, episode } = await readPublishedEpisode(db, body.seriesId, body.episodeId, viewer);
    const ep = episode.data()!;
    if (ep.protected !== true) throw new HttpError(400, "This episode plays without a signed link.");
    const author = await loadAuthor(db, series.data()?.authorId);
    const price = priceOfEpisode(ep, author);
    const unlockId = episodeUnlockId(series.id, episode.id);
    const unlocked = await unlockedSet(db, viewer?.uid, price > 0 ? [unlockId] : []);
    const access = accessFor(viewer, { price, creatorUid: String(series.data()?.authorId ?? "") }, unlocked.has(unlockId));
    if (access === "locked") {
      return Response.json(
        { success: false, locked: true, price, message: viewer ? `Unlock this episode for ${coinsLabel(price)}.` : "Sign in to unlock this episode." },
        { status: viewer ? 402 : 401, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const link = signedVideoLink(String(ep.publicId ?? ""), String(ep.deliveryFormat ?? "mp4"), cloudCredentials());
    return Response.json(
      { success: true, access, playback: { hls: null, file: link.url }, expiresAt: link.expiresAt },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  });
}

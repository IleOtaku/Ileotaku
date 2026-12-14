import "server-only";
import type { DocumentData, DocumentSnapshot, Firestore } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import { allows, animationMaturity, viewerMaturity } from "@/lib/contentRatings";
import { idIsSafe } from "@/lib/animationCatalog";

/** A published episode the viewer is allowed to see at all (age rating checked), or an error. */
export async function readPublishedEpisode(
  db: Firestore, seriesId: unknown, episodeId: unknown, viewer: { uid: string; profile: DocumentData } | null,
): Promise<{ series: DocumentSnapshot; episode: DocumentSnapshot }> {
  if (!idIsSafe(seriesId) || !idIsSafe(episodeId)) throw new HttpError(400, "Invalid episode.");
  const seriesRef = db.collection("animationSeries").doc(seriesId);
  const [series, episode] = await Promise.all([seriesRef.get(), seriesRef.collection("episodes").doc(episodeId).get()]);
  if (!series.exists || !episode.exists) throw new HttpError(404, "Episode not found.");
  const staff = !!viewer && (viewer.uid === series.data()?.authorId || viewer.profile.isAdmin === true);
  if (!staff && (series.data()?.status !== "approved" || episode.data()?.status !== "approved"))
    throw new HttpError(404, "Episode not published.");
  const level = animationMaturity(series.data());
  if (!staff && level !== "general") {
    if (!viewer) throw new HttpError(401, "Sign in to watch this series.");
    if (!allows(viewerMaturity(viewer.profile), level)) throw new HttpError(403, "This series is rated for adults only.");
  }
  return { series, episode };
}

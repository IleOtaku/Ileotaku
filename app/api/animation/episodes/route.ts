import { FieldValue } from "firebase-admin/firestore";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { allows, animationMaturity, viewerMaturity, MATURITY_LABEL } from "@/lib/contentRatings";
import {
  cleanIntro, cleanSeconds, cleanSubtitles, episodePlayback, episodeThumbnail, idIsSafe, validateMediaUrl,
} from "@/lib/animationCatalog";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handle(async () => {
    const u = new URL(request.url);
    const seriesId = u.searchParams.get("seriesId");
    if (!idIsSafe(seriesId)) throw new HttpError(400, "Invalid animation series.");
    const db = adminDb();
    const series = await db.collection("animationSeries").doc(seriesId).get();
    if (!series.exists) throw new HttpError(404, "Animation not found.");
    const ownerView = u.searchParams.get("mine") === "1";
    let approvedOnly = true;
    if (ownerView) {
      const caller = await authenticate(request);
      if (caller.uid !== series.data()?.authorId && caller.profile.isAdmin !== true)
        throw new HttpError(403, "Not authorized.");
      approvedOnly = false;
    } else {
      if (series.data()?.status !== "approved") throw new HttpError(404, "Animation not available.");
      // Rated series: playback only for viewers old enough (checked on the server, not the page).
      const level = animationMaturity(series.data());
      if (level !== "general") {
        if (!request.headers.get("authorization"))
          throw new HttpError(401, `This series is rated ${MATURITY_LABEL[level]}. Sign in to watch.`);
        const viewer = await authenticate(request);
        if (viewer.uid !== series.data()?.authorId && viewer.profile.isAdmin !== true && !allows(viewerMaturity(viewer.profile), level))
          throw new HttpError(403, level === "explicit"
            ? "This series is rated Explicit 18+. It's only for adults whose ID we've checked and who've turned explicit content on."
            : "This series is rated Mature 18+ and is only for adults.");
      }
    }
    const snap = await series.ref.collection("episodes").orderBy("episodeNumber").limit(250).get();
    const seriesArt = String(series.data()?.bannerUrl || series.data()?.posterUrl || "");
    const episodes = snap.docs.filter(d => !approvedOnly || d.data().status === "approved").map(d => {
      const data = d.data();
      const thumbnailUrl = episodeThumbnail({ videoUrl: data.videoUrl, publicId: data.publicId, posterUrl: data.posterUrl, youtubeId: data.youtubeId }, seriesArt);
      if (!approvedOnly) return { ...data, id: d.id, thumbnailUrl, playback: episodePlayback({ videoUrl: data.videoUrl, publicId: data.publicId }) };
      // Viewers get a stream, not the uploaded file: no original URL, public id or rights evidence.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { videoUrl, publicId, rightsEvidenceUrl, reviewNote, ...rest } = data;
      return { ...rest, id: d.id, thumbnailUrl, playback: episodePlayback({ videoUrl, publicId }) };
    });
    return Response.json({ episodes }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

async function verifiedCloudinaryAsset(url: string, publicId: string): Promise<boolean> {
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const key = process.env.CLOUDINARY_API_KEY;
  const secret = process.env.CLOUDINARY_API_SECRET;
  // Never publish an externally supplied URL without a confirmed asset.
  if (!cloud || !key || !secret) throw new HttpError(503, "Secure video verification isn't configured yet.");
  const credentials = Buffer.from(key + ":" + secret).toString("base64");
  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/resources/video/upload/${publicId.split("/").map(encodeURIComponent).join("/")}`,
    { headers: { Authorization: `Basic ${credentials}` }, cache: "no-store" },
  );
  if (!res.ok) return false;
  const media = await res.json() as { secure_url?: string; resource_type?: string; type?: string; format?: string; bytes?: number };
  return media.resource_type === "video" && media.type === "upload" &&
    typeof media.bytes === "number" && media.bytes > 1000 &&
    media.secure_url === url;
}

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.creatorAccessRevoked === true) throw new HttpError(403, "Creator access was removed. Contact support to appeal.");
    if (caller.profile.isBanned === true) throw new HttpError(403, "Your account cannot publish.");
    const payload = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (!idIsSafe(payload.seriesId)) throw new HttpError(400, "Invalid series.");
    const seriesRef = adminDb().collection("animationSeries").doc(payload.seriesId);
    const series = await seriesRef.get();
    if (!series.exists || series.data()?.authorId !== caller.uid || series.data()?.source !== "creator")
      throw new HttpError(403, "Only the original creator can submit episodes.");
    if (series.data()?.status === "removed") throw new HttpError(403, "Series is disabled.");
    if (payload.rightsAccepted !== true) throw new HttpError(400, "You must confirm ownership of every element in the episode.");
    const publicId = typeof payload.publicId === "string" ? payload.publicId : "";
    const url = payload.videoUrl;
    if (!validateMediaUrl(url) || !publicId.startsWith(`animations/${caller.uid}/${series.id}/`) ||
      publicId.length > 350 || !/^[A-Za-z0-9_\/-]+$/.test(publicId))
      throw new HttpError(400, "Upload the episode with ÍléOtaku's studio video uploader.");
    if (!await verifiedCloudinaryAsset(url as string, publicId))
      throw new HttpError(400, "Video couldn't be verified on the registered media account.");
    const episodeNumber = payload.episodeNumber;
    const title = typeof payload.title === "string" ? payload.title.trim().slice(0, 160) : "";
    if (!Number.isInteger(episodeNumber) || (episodeNumber as number) < 1 ||
        (episodeNumber as number) > 10000 || title.length < 2)
      throw new HttpError(400, "Provide a valid episode number and title.");
    const now = new Date().toISOString();
    const episodes = seriesRef.collection("episodes");
    const existing = await episodes.where("episodeNumber", "==", episodeNumber).limit(1).get();
    if (!existing.empty) throw new HttpError(409, "This episode number is already used.");
    const ep = episodes.doc("episode-" + String(episodeNumber).padStart(5, "0"));
    const durationSeconds = cleanSeconds(payload.durationSeconds) ?? 0;
    const intro = cleanIntro(payload.introStart, payload.introEnd);
    const creditsStart = cleanSeconds(payload.creditsStart);
    const batch = adminDb().batch();
    batch.create(ep, {
      seriesId: series.id, authorId: caller.uid, title, episodeNumber,
      videoUrl: url, publicId, posterUrl: "",
      durationSeconds,
      synopsis: typeof payload.synopsis === "string" ? payload.synopsis.trim().slice(0, 1000) : "",
      ...(intro ?? {}),
      ...(creditsStart !== undefined && (!durationSeconds || creditsStart < durationSeconds) ? { creditsStart } : {}),
      subtitles: cleanSubtitles(payload.subtitles),
      status: "pending", coins: 0, // secure signed delivery required before paid episodes
      rightsEvidenceUrl: series.data()?.rightsEvidenceUrl || "",
      attribution: series.data()?.attribution || "",
      createdAt: now, reviewedAt: "", reviewNote: "",
    });
    const reviewRef = adminDb().collection("animationEpisodeReviewQueue").doc(series.id + "_" + ep.id);
    batch.create(reviewRef, {
      seriesId: series.id, episodeId: ep.id, authorId: caller.uid,
      title, episodeNumber, videoUrl: url, rightsEvidenceUrl: series.data()?.rightsEvidenceUrl || "",
      status: "pending", createdAt: now,
    });
    await batch.commit();
    return Response.json({ success: true, id: ep.id, status: "pending" }, { status: 201 });
  });
}

/** The creator fixes an episode's details after upload: title, synopsis, skip-intro markers, end
 * credits and subtitles. The video itself never changes here. */
export async function PATCH(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const payload = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (!idIsSafe(payload.seriesId) || !idIsSafe(payload.episodeId)) throw new HttpError(400, "Invalid episode.");
    const seriesRef = adminDb().collection("animationSeries").doc(payload.seriesId);
    const ref = seriesRef.collection("episodes").doc(payload.episodeId);
    const [series, ep] = await Promise.all([seriesRef.get(), ref.get()]);
    if (!series.exists || !ep.exists) throw new HttpError(404, "Episode not found.");
    if (series.data()?.authorId !== caller.uid && caller.profile.isAdmin !== true) throw new HttpError(403, "Only the creator can edit this episode.");
    if (ep.data()?.status === "removed") throw new HttpError(403, "Episode is disabled.");
    const duration = Number(ep.data()?.durationSeconds) || 7200;
    const patch: Record<string, unknown> = {};
    if (typeof payload.title === "string") {
      const title = payload.title.trim().slice(0, 160);
      if (title.length < 2) throw new HttpError(400, "Give the episode a title.");
      patch.title = title;
    }
    if (typeof payload.synopsis === "string") patch.synopsis = payload.synopsis.trim().slice(0, 1000);
    if ("introStart" in payload || "introEnd" in payload) {
      if (payload.introStart === null || payload.introStart === "") { patch.introStart = FieldValue.delete(); patch.introEnd = FieldValue.delete(); }
      else {
        const intro = cleanIntro(payload.introStart, payload.introEnd);
        if (!intro || intro.introEnd > duration) throw new HttpError(400, "The intro must end after it starts, inside the episode, and last under 4 minutes.");
        Object.assign(patch, intro);
      }
    }
    if ("creditsStart" in payload) {
      const credits = cleanSeconds(payload.creditsStart);
      patch.creditsStart = credits !== undefined && credits < duration ? credits : FieldValue.delete();
    }
    if ("subtitles" in payload) patch.subtitles = cleanSubtitles(payload.subtitles);
    if (!Object.keys(patch).length) throw new HttpError(400, "Nothing to update.");
    await ref.update(patch);
    return Response.json({ success: true });
  });
}

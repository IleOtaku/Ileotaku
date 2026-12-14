/** Rights and approval constraints shared by creators, moderators and import scripts. */
export type AnimationStatus = "pending" | "approved" | "rejected" | "removed";
export type RightsBasis = "original" | "licensed" | "cc-by" | "cc-by-sa" | "public-domain";
export interface AnimationSeries {
  id: string;
  title: string;
  synopsis: string;
  posterUrl: string;
  authorId: string;
  creatorName: string;
  status: AnimationStatus;
  rightsBasis: RightsBasis | "official-link";
  rightsEvidenceUrl: string;
  license: string;
  licenseUrl: string;
  attribution: string;
  createdAt: string;
  updatedAt: string;
  source: "creator" | "open_license" | "official_external";
  reviewNote?: string;
  /** Wide 16:9 key art for the hero and series banner. Portrait art lives in posterUrl. */
  bannerUrl?: string;
  genres?: string[];
  contentRating?: ContentRating;
  /** Content rating (lib/contentRatings.ts animationMaturity); older series only have contentRating. */
  maturity?: "general" | "mature" | "explicit";
  /** Set when an admin rated the series; the creator can't lower it afterwards. */
  maturityLockedAt?: string;
  audioLanguage?: string;
  /** Maintained by the server: approved episodes, newest approval, distinct plays. */
  episodeCount?: number;
  latestEpisodeAt?: string;
  plays?: number;
  /** Official free titles: what kind of animation it is, for Screen's rails and filters. */
  kind?: "anime" | "donghua" | "african";
}
export interface AnimationEpisode {
  id: string;
  seriesId: string;
  /** Enriched for admin review so episodes can be searched by their series title. */
  seriesTitle?: string;
  authorId: string;
  title: string;
  episodeNumber: number;
  videoUrl: string;
  officialUrl?: string;
  externalPlaylist?: boolean;
  posterUrl: string;
  durationSeconds: number;
  status: AnimationStatus;
  coins: number;
  rightsEvidenceUrl: string;
  attribution: string;
  createdAt: string;
  reviewNote?: string;
  synopsis?: string;
  publicId?: string;
  /** Opening credits, in seconds, for "Skip intro". Both present or both absent. */
  introStart?: number;
  introEnd?: number;
  /** Where the end credits start, so "Next episode" can appear before the very end. */
  creditsStart?: number;
  subtitles?: SubtitleTrack[];
  /** Public responses carry these instead of videoUrl: an HLS stream where we can make one, and a
   * file to fall back to. */
  playback?: EpisodePlayback;
  thumbnailUrl?: string;
  /** Official free anime: a video on the rightsholder's own YouTube channel, played through
   * YouTube's embedded player (YouTube hosts, streams and controls it; we never copy the file). */
  youtubeId?: string;
  /** Paid episodes (lib/paidMedia.ts): the video is a private Cloudinary asset served only through
   * expiring signed links from /api/animation/playback. Set by the server when it's first priced. */
  protected?: boolean;
  deliveryFormat?: string;
  /** Public responses: what it costs this viewer right now (0 = free) and whether they can watch. */
  price?: number;
  access?: import("./paidMedia").PaidAccess;
}
export interface SubtitleTrack { lang: string; label: string; url: string }
export interface EpisodePlayback { hls: string | null; file: string }

export const ANIMATION_GENRES = [
  "Action", "Adventure", "Comedy", "Drama", "Fantasy", "Horror", "Mystery", "Romance",
  "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Folklore", "Mecha", "Music", "Kids",
] as const;
export type ContentRating = "all" | "13+" | "16+" | "18+";
export const CONTENT_RATINGS: ContentRating[] = ["all", "13+", "16+", "18+"];
export const SUBTITLE_LANGUAGES: Record<string, string> = {
  en: "English", yo: "Yorùbá", ig: "Igbo", ha: "Hausa", pcm: "Naijá", fr: "Français", sw: "Kiswahili",
  ar: "العربية", pt: "Português", es: "Español", ja: "日本語",
};

export function cleanGenres(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set<string>(ANIMATION_GENRES);
  return Array.from(new Set(value.filter((g): g is string => typeof g === "string" && allowed.has(g)))).slice(0, 4);
}

/** Seconds field from a form: a finite number within the episode, else undefined. */
export function cleanSeconds(value: unknown, max = 7200): number | undefined {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 10) / 10 : undefined;
}

/** Intro markers are only kept as a sensible pair: start before end, at most 4 minutes long. */
export function cleanIntro(start: unknown, end: unknown): { introStart: number; introEnd: number } | null {
  const a = cleanSeconds(start);
  const b = cleanSeconds(end);
  if (a === undefined || b === undefined || b <= a || b - a > 240) return null;
  return { introStart: a, introEnd: b };
}

function ourCloud(): string { return process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || ""; }

/** A subtitle file uploaded through our raw uploader: https, our cloud, .vtt. */
export function validateSubtitleUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 2000) return false;
  try {
    const u = new URL(url);
    const cloud = ourCloud();
    return !!cloud && u.protocol === "https:" && u.hostname === "res.cloudinary.com" &&
      u.pathname.startsWith("/" + cloud + "/raw/upload/") && u.pathname.endsWith(".vtt") && !u.pathname.includes("..");
  } catch { return false; }
}

export function cleanSubtitles(value: unknown): SubtitleTrack[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: SubtitleTrack[] = [];
  for (const item of value.slice(0, 8)) {
    const t = item as Partial<SubtitleTrack> | null;
    if (!t || typeof t.lang !== "string" || !(t.lang in SUBTITLE_LANGUAGES) || seen.has(t.lang)) continue;
    if (!validateSubtitleUrl(t.url)) continue;
    seen.add(t.lang);
    out.push({ lang: t.lang, label: SUBTITLE_LANGUAGES[t.lang], url: t.url });
  }
  return out;
}

/** Artwork uploaded through our image uploader. */
export function validateArtworkUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 2000) return false;
  try {
    const u = new URL(url);
    const cloud = ourCloud();
    return !!cloud && u.protocol === "https:" && u.hostname === "res.cloudinary.com" &&
      u.pathname.startsWith("/" + cloud + "/image/upload/") && !u.pathname.includes("..");
  } catch { return false; }
}

/** `animations/uid/series/file` from a Cloudinary video URL (version and extension removed). */
export function cloudinaryVideoPublicId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname !== "res.cloudinary.com") return null;
    const marker = "/video/upload/";
    const at = u.pathname.indexOf(marker);
    if (at < 0) return null;
    const parts = u.pathname.slice(at + marker.length).split("/");
    // Drop transformation segments and the version, which come before the public id.
    while (parts.length > 1 && (/^v\d+$/.test(parts[0]) || parts[0].includes(",") || /^[a-z]{1,3}_/.test(parts[0]))) parts.shift();
    const id = parts.join("/").replace(/\.[A-Za-z0-9]+$/, "");
    return /^[A-Za-z0-9_\/-]+$/.test(id) ? id : null;
  } catch { return null; }
}

function cloudOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.hostname === "res.cloudinary.com" ? u.pathname.split("/")[1] || null : null;
  } catch { return null; }
}

/**
 * How a viewer's browser receives an episode. Videos on our Cloudinary are streamed as adaptive HLS
 * (many short encrypted-in-transit segments the player assembles in memory, never one file the
 * browser offers to save), with a progressive MP4 only as the fallback when a stream isn't ready.
 * Open-licence films keep their original Commons file, which anyone may legally download anyway.
 */
export function episodePlayback(ep: Pick<AnimationEpisode, "videoUrl" | "publicId">): EpisodePlayback | null {
  if (!ep.videoUrl) return null;
  const cloud = cloudOf(ep.videoUrl);
  const id = ep.publicId || (cloud ? cloudinaryVideoPublicId(ep.videoUrl) : null);
  if (cloud && id) {
    const base = `https://res.cloudinary.com/${cloud}/video/upload`;
    return { hls: `${base}/sp_auto/${id}.m3u8`, file: `${base}/q_auto/${id}.mp4` };
  }
  return { hls: null, file: ep.videoUrl };
}

/** A 16:9 still for episode cards, cut from the video itself when nothing was uploaded. */
export function episodeThumbnail(ep: Pick<AnimationEpisode, "videoUrl" | "publicId" | "posterUrl" | "youtubeId">, seriesArt = ""): string {
  if (ep.posterUrl) return ep.posterUrl;
  if (isYouTubeId(ep.youtubeId)) return youtubeThumbnail(ep.youtubeId);
  const cloud = ep.videoUrl ? cloudOf(ep.videoUrl) : null;
  const id = ep.publicId || (cloud && ep.videoUrl ? cloudinaryVideoPublicId(ep.videoUrl) : null);
  if (cloud && id) return `https://res.cloudinary.com/${cloud}/video/upload/so_6,w_640,h_360,c_fill,q_auto/${id}.jpg`;
  return seriesArt;
}

/** A YouTube video id: exactly 11 URL-safe characters. */
export function isYouTubeId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{11}$/.test(value);
}
export function youtubeThumbnail(id: string): string {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}
/** Privacy-enhanced embed: no YouTube cookies until the viewer presses play. */
export function youtubeEmbedUrl(id: string, opts: { start?: number; autoplay?: boolean; origin?: string } = {}): string {
  const q = new URLSearchParams({
    enablejsapi: "1", rel: "0", modestbranding: "1", playsinline: "1", iv_load_policy: "3",
  });
  if (opts.autoplay) q.set("autoplay", "1");
  if (opts.start && opts.start > 0) q.set("start", String(Math.floor(opts.start)));
  if (opts.origin) q.set("origin", opts.origin);
  return `https://www.youtube-nocookie.com/embed/${id}?${q.toString()}`;
}
export function youtubeWatchUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

export const SOURCE_LABEL: Record<AnimationSeries["source"], string> = {
  creator: "ÍléOtaku Original",
  open_license: "Open film",
  official_external: "Official free anime",
};

const KIND_LABEL: Record<NonNullable<AnimationSeries["kind"]>, string> = {
  anime: "Free anime", donghua: "Donghua", african: "Made in Africa",
};
/** What Screen calls a title: Original, Open film, or the kind of official free stream. */
export function sourceLabel(series: Pick<AnimationSeries, "source" | "kind">): string {
  if (series.source === "official_external" && series.kind) return KIND_LABEL[series.kind] ?? SOURCE_LABEL.official_external;
  return SOURCE_LABEL[series.source];
}

export const VALID_RIGHTS: RightsBasis[] = ["original", "licensed", "cc-by", "cc-by-sa", "public-domain"];
export function verifyRightsInput(value: unknown): value is RightsBasis {
  return typeof value === "string" && VALID_RIGHTS.includes(value as RightsBasis);
}
export function validateMediaUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 2000) return false;
  try {
    const u = new URL(url);
    const configured = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    if (!configured) return false;
    return u.protocol === "https:" && u.hostname === "res.cloudinary.com" &&
      u.pathname.startsWith("/" + configured + "/video/upload/") &&
      !u.pathname.includes("..");
  } catch { return false; }
}
export function validateEvidenceUrl(url: unknown): boolean {
  try {
    if (typeof url !== "string" || url.length < 12 || url.length > 1000) return false;
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !!parsed.hostname && !["localhost", "127.0.0.1"].includes(parsed.hostname);
  } catch { return false; }
}
export const idIsSafe = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,150}$/.test(value);

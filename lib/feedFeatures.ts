/**
 * What a feed post is "about", for the For You interest model (lib/feedPreferences.ts on the device,
 * lib/server/feedRanker.ts on the server). Pure and client-safe.
 *
 * A post's features are short keys, one kind per prefix:
 *   c:<uid>      the creator
 *   t:<tag>      each hashtag (lowercased)
 *   s:<soundId>  the sound it uses (a trend people follow, like on TikTok)
 *   w:<seriesId> the story/manga/anime it is fan art or a clip of
 *   x:<seriesId> the AI Shorts series it is a part of
 *   f:<format>   video, image, text or poll
 *   ai:1         made with AI
 *
 * The device scores each key from what the viewer does (watching to the end, skipping fast,
 * liking, sharing...), and sends the scores with each For You request. Nothing is stored on a server.
 */

export type FeatureKind = "c" | "t" | "s" | "w" | "x" | "f" | "ai";

/** How much one point on a key of each kind says about a post. A creator is the strongest
 * signal; a format alone barely matters. Hashtags are shared out across a post's tags. */
export const FEATURE_WEIGHTS: Record<FeatureKind, number> = { c: 1, t: 0.8, s: 0.55, w: 0.75, x: 0.9, f: 0.2, ai: 0.35 };

const KEY = /^(c|t|s|w|x|f|ai):[^\s:]{1,64}$/u;
export const isFeatureKey = (key: string) => KEY.test(key);
export const featureKind = (key: string) => key.slice(0, key.indexOf(":")) as FeatureKind;

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const clean = (v: unknown) => (typeof v === "string" && ID.test(v) ? v : null);

export interface FeaturePost {
  uid?: string;
  hashtags?: string[];
  soundId?: string | null;
  taggedSeriesId?: string | null;
  seriesId?: string | null;
  mediaType?: string;
  type?: string;
  aiGenerated?: boolean;
}

export function formatOf(p: FeaturePost): string {
  if (p.type === "poll") return "poll";
  if (p.mediaType === "video") return "video";
  if (p.mediaType === "image" || p.mediaType === "images") return "image";
  return "text";
}

/** The keys a post carries. Hashtags are capped at 10, like at posting time. */
export function featureKeys(p: FeaturePost): string[] {
  const keys: string[] = [];
  const uid = clean(p.uid);
  if (uid) keys.push(`c:${uid}`);
  for (const raw of (Array.isArray(p.hashtags) ? p.hashtags : []).slice(0, 10)) {
    const tag = typeof raw === "string" ? raw.toLowerCase().replace(/^#/, "") : "";
    if (tag && isFeatureKey(`t:${tag}`)) keys.push(`t:${tag}`);
  }
  const sound = clean(p.soundId);
  if (sound) keys.push(`s:${sound}`);
  const work = clean(p.taggedSeriesId);
  if (work) keys.push(`w:${work}`);
  const series = clean(p.seriesId);
  if (series) keys.push(`x:${series}`);
  keys.push(`f:${formatOf(p)}`);
  if (p.aiGenerated === true) keys.push("ai:1");
  return [...new Set(keys)];
}

/** Score cap per key, either way. */
export const FEATURE_CAP = 40;

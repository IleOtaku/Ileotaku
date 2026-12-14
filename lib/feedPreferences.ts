import type { CreatorPost } from "@/types";
import { FEATURE_CAP, featureKeys, featureKind, isFeatureKey, type FeaturePost } from "@/lib/feedFeatures";

/**
 * The For You interest model: private, on this device only. Nothing here is uploaded to Firestore
 * or shared with advertisers; the scores go along with each For You request and are not kept.
 *
 * Like TikTok, it learns mostly from how someone watches, not only from taps: scrolling past fast
 * says "not for me", staying, finishing and rewatching say "more of this", and likes, comments,
 * saves, shares and follows say it loudest. Each signal scores the post's features (creator,
 * hashtags, sound, the story it's about, format, AI; see lib/feedFeatures.ts). Scores fade with a
 * two-week half-life, so the feed follows what someone is into now.
 */
export type FeedSignal =
  | "skip" | "linger" | "completion" | "replay"
  | "like" | "comment" | "save" | "share" | "follow" | "profileVisit"
  | "notInterested";

export const SIGNAL_POINTS: Record<FeedSignal, number> = {
  skip: -2, linger: 1.5, completion: 3, replay: 3,
  like: 5, comment: 5, save: 6, share: 7, follow: 9, profileVisit: 3,
  notInterested: -15,
};
/** Format and "made with AI" are broad, so one signal moves them less. */
const KIND_SCALE: Record<string, number> = { f: 0.25, ai: 0.5 };
const POSITIVE: ReadonlySet<FeedSignal> = new Set(["completion", "replay", "like", "comment", "save", "share", "follow"]);
const HALF_LIFE_DAYS = 14;
const MAX_FEATURES = 300;
const MAX_RECENT = 40;

export interface FeedInterests {
  /** Feature key → score in [-40, 40]. */
  features: Record<string, number>;
  /** Posts this viewer recently engaged with, newest last: seeds for "people who liked this also liked". */
  recent: string[];
  hiddenPostIds: string[];
  hiddenCreators: string[];
  /** Older shape, still sent so a server that predates features keeps personalising. */
  tags: Record<string, number>;
  creators: Record<string, number>;
}

interface Stored {
  v: 3;
  at: number;
  features: Record<string, number>;
  recent: string[];
  hiddenPostIds: string[];
  hiddenCreators: string[];
}

const blank = (): Stored => ({ v: 3, at: Date.now(), features: {}, recent: [], hiddenPostIds: [], hiddenCreators: [] });
const keyFor = (uid?: string) => `ileotaku-feed-preferences-v3:${uid ?? "guest"}`;
const legacyKey = (uid: string) => `ileotaku-feed-preferences-v2:${uid}`;
const strings = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-max) : []);

function cleanFeatures(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object") return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (isFeatureKey(k) && typeof n === "number" && Number.isFinite(n)) out[k] = Math.max(-FEATURE_CAP, Math.min(FEATURE_CAP, n));
  }
  return out;
}

/** Pure: every score multiplied by 0.5 per half-life since `at`. */
export function decayed(features: Record<string, number>, at: number, now: number): Record<string, number> {
  const days = Math.max(0, (now - at) / 86_400_000);
  if (days < 0.01) return { ...features };
  const factor = Math.pow(0.5, days / HALF_LIFE_DAYS);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(features)) if (Math.abs(v * factor) >= 0.05) out[k] = v * factor;
  return out;
}

/** Pure: the model after one signal on one post. */
export function applySignal(state: Stored, post: FeaturePost & { id: string }, signal: FeedSignal, now: number): Stored {
  const features = decayed(state.features, state.at, now);
  const amount = SIGNAL_POINTS[signal];
  for (const key of featureKeys(post)) {
    const next = (features[key] ?? 0) + amount * (KIND_SCALE[featureKind(key)] ?? 1);
    features[key] = Math.max(-FEATURE_CAP, Math.min(FEATURE_CAP, next));
  }
  const pruned = Object.fromEntries(
    Object.entries(features).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, MAX_FEATURES),
  );
  let recent = state.recent;
  if (POSITIVE.has(signal)) recent = [...recent.filter((id) => id !== post.id), post.id].slice(-MAX_RECENT);
  if (signal === "skip" || signal === "notInterested") recent = recent.filter((id) => id !== post.id);
  let hiddenPostIds = state.hiddenPostIds;
  if (signal === "notInterested" && !hiddenPostIds.includes(post.id)) hiddenPostIds = [...hiddenPostIds, post.id].slice(-500);
  return { ...state, at: now, features: pruned, recent, hiddenPostIds };
}

/** Pure: how a stay on a post reads. Fast scroll-pasts are skips; most of a video, or a long look
 * at a photo or text post, is interest. Completions and replays are recorded on their own. */
export function dwellSignal(ms: number, opts: { video: boolean; fraction?: number }): FeedSignal | null {
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (opts.video) {
    const f = typeof opts.fraction === "number" && Number.isFinite(opts.fraction) ? opts.fraction : 0;
    if (ms < 1500 || (f < 0.2 && ms < 4000)) return "skip";
    if (f >= 0.5 && f < 0.8) return "linger";
    return null;
  }
  if (ms < 1200) return "skip";
  if (ms >= 7000) return "linger";
  return null;
}

function read(uid?: string): Stored {
  if (typeof window === "undefined") return blank();
  try {
    const data = JSON.parse(localStorage.getItem(keyFor(uid)) ?? "null") as Partial<Stored> | null;
    if (data && data.v === 3) {
      return {
        v: 3, at: typeof data.at === "number" && Number.isFinite(data.at) ? data.at : Date.now(),
        features: cleanFeatures(data.features), recent: strings(data.recent, MAX_RECENT),
        hiddenPostIds: strings(data.hiddenPostIds, 500), hiddenCreators: strings(data.hiddenCreators, 150),
      };
    }
    // One-time move from the hashtag/creator-only model.
    if (uid) {
      const old = JSON.parse(localStorage.getItem(legacyKey(uid)) ?? "null") as Record<string, unknown> | null;
      if (old && typeof old === "object") {
        const features: Record<string, number> = {};
        for (const [t, v] of Object.entries((old.tags ?? {}) as Record<string, number>)) features[`t:${t.toLowerCase()}`] = v;
        for (const [c, v] of Object.entries((old.creators ?? {}) as Record<string, number>)) features[`c:${c}`] = v;
        return { ...blank(), features: cleanFeatures(features), hiddenPostIds: strings(old.hiddenPostIds, 500), hiddenCreators: strings(old.hiddenCreators, 150) };
      }
    }
  } catch { /* corrupted or blocked storage: start fresh */ }
  return blank();
}

function write(uid: string | undefined, state: Stored) {
  try { localStorage.setItem(keyFor(uid), JSON.stringify(state)); } catch { /* Private browsing */ }
}

export function getFeedInterests(uid?: string): FeedInterests {
  const state = read(uid);
  const features = decayed(state.features, state.at, Date.now());
  const tags: Record<string, number> = {};
  const creators: Record<string, number> = {};
  for (const [k, v] of Object.entries(features)) {
    if (k.startsWith("t:")) tags[k.slice(2)] = Math.max(-30, Math.min(30, v));
    else if (k.startsWith("c:")) creators[k.slice(2)] = Math.max(-30, Math.min(30, v));
  }
  return { features, recent: state.recent, hiddenPostIds: state.hiddenPostIds, hiddenCreators: state.hiddenCreators, tags, creators };
}

/** Works signed out too: a guest's feed learns on their device just the same. */
export function recordFeedSignal(uid: string | undefined, post: Pick<CreatorPost, "id" | "uid" | "hashtags"> & FeaturePost, signal: FeedSignal): void {
  if (typeof window === "undefined" || !post?.id) return;
  write(uid, applySignal(read(uid), post, signal, Date.now()));
}

/** Call when a post leaves the screen. */
export function recordDwell(uid: string | undefined, post: Pick<CreatorPost, "id" | "uid" | "hashtags"> & FeaturePost, ms: number, opts: { video: boolean; fraction?: number }): void {
  const signal = dwellSignal(ms, opts);
  if (signal) recordFeedSignal(uid, post, signal);
}

export interface TopInterests { tags: string[]; creators: string[]; sounds: string[]; works: string[] }

/** What the feed thinks this person is into right now, strongest first ("Your interests"). */
export function getTopInterests(uid?: string, limit = 8): TopInterests {
  const { features } = getFeedInterests(uid);
  const top = (prefix: string) => Object.entries(features)
    .filter(([k, v]) => k.startsWith(prefix) && v >= 3)
    .sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k]) => k.slice(prefix.length));
  return { tags: top("t:"), creators: top("c:"), sounds: top("s:"), works: top("w:") };
}

/** Drop one learned interest ("show less of this"). */
export function forgetInterest(uid: string | undefined, key: string): void {
  if (typeof window === "undefined" || !isFeatureKey(key)) return;
  const state = read(uid);
  const features = decayed(state.features, state.at, Date.now());
  features[key] = Math.min(features[key] ?? 0, -10);
  write(uid, { ...state, at: Date.now(), features });
}

/** "Refresh your For You": start learning again from scratch. Hidden posts and creators stay hidden. */
export function resetFeedInterests(uid?: string): void {
  if (typeof window === "undefined") return;
  const state = read(uid);
  write(uid, { ...blank(), hiddenPostIds: state.hiddenPostIds, hiddenCreators: state.hiddenCreators });
  try { localStorage.removeItem(seenKey(uid)); } catch { /* ignore */ }
}

export function isFeedHidden(uid: string | undefined, post: Pick<CreatorPost,"id"|"uid">): boolean {
  const pref = getFeedInterests(uid);
  return pref.hiddenPostIds.includes(post.id) || pref.hiddenCreators.includes(post.uid);
}

const seenKey = (uid?: string) => `ileotaku-feed-seen-v1:${uid ?? "guest"}`;

/** Posts this device has already shown, newest last, so For You can avoid repeating them. Stays on the device. */
export function getSeenPostIds(uid?: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const list = JSON.parse(localStorage.getItem(seenKey(uid)) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(-500) : [];
  } catch { return []; }
}

export function markPostSeen(uid: string | undefined, postId: string): void {
  if (typeof window === "undefined") return;
  try {
    const list = getSeenPostIds(uid).filter((id) => id !== postId);
    list.push(postId);
    localStorage.setItem(seenKey(uid), JSON.stringify(list.slice(-500)));
  } catch { /* Private browsing */ }
}

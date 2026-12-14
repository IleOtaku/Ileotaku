/**
 * ÍléOtaku For You ranking. Server-only: the weights never ship to browsers, and every input is either
 * written by the server (unique viewers, completions, shares, watch time — see app/api/feed/engage) or
 * bounded by the number of unique viewers, so a forged counter can't buy reach.
 *
 * The model, in one line per idea:
 *  1. QUALITY is a rate, not a total: weighted engagement per unique viewer, smoothed towards a prior
 *     (Bayesian average), so 3 likes from 4 viewers beats 10 likes from 2,000.
 *  2. EVERY NEW POST GETS TESTED: an exploration bonus that shrinks as a post collects viewers (UCB), spread
 *     across viewers by a stable per-viewer draw, so new and unverified creators get a real audience and
 *     then keep it only if people engage. Verification gives a higher starting prior and a larger test
 *     audience, never a free pass.
 *  3. FRESHNESS is computed at read time (half-life decay), never frozen into a stored score.
 *  4. PERSONAL, like TikTok: the viewer's on-device interest model (lib/feedPreferences.ts; sent per
 *     request, never stored) scores each post's creator, hashtags, sound, story, format and AI-ness
 *     from how they watch: fast skips, finishes, rewatches, likes, shares. The more the device has
 *     learned, the more it counts. Follows and followed hashtags add on top; hidden creators/posts
 *     are removed; already-seen posts sink.
 *  4b. CO-ENGAGEMENT: "people who liked what you liked also liked this", from who liked which post in
 *     the candidate pool (item-to-item similarity), seeded by the viewer's likes and recent engagement.
 *  4c. DISCOVERY: one slot in five goes to a well-performing post outside the viewer's known
 *     interests, so the feed keeps finding new things instead of narrowing into a bubble.
 *  5. BOOSTS do exactly what is sold: "N× ranking" while active.
 *  6. VARIETY: a page never runs the same creator back to back and spreads creators and formats out.
 */
import type { CreatorPost } from "@/types";
import { visibleToViewer, type Maturity } from "@/lib/contentRatings";
import { BOOST_TIERS } from "@/lib/boostConfig";
import { FEATURE_WEIGHTS, featureKeys, featureKind } from "@/lib/feedFeatures";

export type Tier = "gold" | "purple" | "blue" | "white" | "none";

/** Prior engagement rate (what we assume before anyone has seen the post) and exploration weight per tier. */
const TIER_PARAMS: Record<Tier, { prior: number; explore: number }> = {
  gold: { prior: 0.45, explore: 1.8 },
  purple: { prior: 0.15, explore: 1.35 },
  blue: { prior: 0.12, explore: 1.2 },
  white: { prior: 0.1, explore: 1.08 },
  none: { prior: 0.08, explore: 1 },
};

/** How much each action says "this viewer actually cared", per unique viewer. */
const WEIGHTS = { like: 1, comment: 2, save: 2.5, share: 3, repost: 3.5, profileVisit: 1.5, completion: 1, replay: 0.5, watch: 1.2 };
/** Pseudo-viewers behind the prior: how much evidence it takes to move away from it. */
const PRIOR_VIEWERS = 12;
/** Size of the test-audience bonus for a post nobody has seen, before the per-viewer draw. Tuned so an
 * untested post competes roughly evenly with a well-liked established one (scripts/test-feed-ranker.cjs). */
const EXPLORATION = 0.12;
const HALF_LIFE_HOURS = 48;
/** Floor on freshness so a small catalogue still has something to show. */
const EVERGREEN_FLOOR = 0.1;
const SEEN_FACTOR = 0.08;

export function tierOf(p: Pick<CreatorPost, "isFounder" | "isAdmin" | "isVerified" | "verifiedType" | "isPublisher">): Tier {
  if (p.isFounder) return "gold";
  if (p.isAdmin) return "purple";
  const type = p.verifiedType ?? (p.isPublisher ? "publisher" : undefined);
  if (p.isVerified && type === "publisher") return "purple";
  if (p.isVerified && type === "creator") return "blue";
  if (p.isVerified) return "white";
  return "none";
}

/** Stable hash of a string to [0, 1) (FNV-1a). */
export function hash01(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 4294967296;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** Unique viewers a post has had. Never fewer than the people who liked it. */
export function uniqueViewersOf(p: Partial<CreatorPost> & { uniqueViewers?: number }): number {
  const likes = Array.isArray(p.likes) ? p.likes.length : 0;
  return Math.max(num(p.uniqueViewers ?? p.viewCount), likes);
}

/** Smoothed engagement per unique viewer. Every signal is capped at one per viewer, so inflating a
 * counter past the audience it was shown to does nothing. */
export function engagementRate(p: Partial<CreatorPost> & { uniqueViewers?: number }): number {
  const n = uniqueViewersOf(p);
  const cap = (v: unknown) => Math.min(num(v), n);
  let positives =
    WEIGHTS.like * cap(Array.isArray(p.likes) ? p.likes.length : 0) +
    WEIGHTS.comment * cap(p.commentCount) +
    WEIGHTS.save * cap(p.bookmarkCount) +
    WEIGHTS.share * cap(p.shareCount) +
    WEIGHTS.repost * cap(p.repostCount) +
    WEIGHTS.profileVisit * cap(p.profileVisitsFromPost) +
    WEIGHTS.completion * cap(p.completedViews) +
    WEIGHTS.replay * Math.min(num(p.replayCount), n * 2);
  const duration = num(p.videoDuration);
  if (p.mediaType === "video" && duration > 0 && n > 0) {
    const watchRatio = Math.min(1.5, num(p.watchTime) / (n * duration));
    positives += WEIGHTS.watch * watchRatio * n;
  }
  const { prior } = TIER_PARAMS[tierOf(p as CreatorPost)];
  return (positives + prior * PRIOR_VIEWERS) / (n + PRIOR_VIEWERS);
}

/** Bonus that gives untested posts an audience and fades as evidence arrives (1/√viewers). */
export function explorationBonus(p: Partial<CreatorPost> & { uniqueViewers?: number }): number {
  const n = uniqueViewersOf(p);
  const { explore } = TIER_PARAMS[tierOf(p as CreatorPost)];
  return (EXPLORATION * explore) / Math.sqrt(n + 1);
}

/** Per-viewer, per-post draw in [0, 2.5), skewed so a new post wins strongly for some viewers and not
 * at all for others (mean ≈ 0.83). Stable for a day, so the feed doesn't reshuffle on refresh. */
export function explorationDraw(viewerKey: string, postId: string, day: number): number {
  const u = hash01(`${viewerKey}:${postId}:${day}`);
  return 2.5 * u * u;
}

export function freshness(createdAt: string, now: number): number {
  const ageHours = Math.max(0, (now - new Date(createdAt).getTime()) / 3_600_000);
  if (!Number.isFinite(ageHours)) return EVERGREEN_FLOOR;
  return EVERGREEN_FLOOR + (1 - EVERGREEN_FLOOR) * Math.pow(0.5, ageHours / HALF_LIFE_HOURS);
}

export function boostMultiplier(p: Pick<CreatorPost, "boostLevel" | "boostExpiresAt">, now: number): number {
  const level = p.boostLevel;
  if (!level || !p.boostExpiresAt || new Date(p.boostExpiresAt).getTime() <= now) return 1;
  return BOOST_TIERS[level as 1 | 2 | 3]?.multiplier ?? 1;
}

export interface ViewerContext {
  uid?: string;
  following: Set<string>;
  followedTags: Set<string>;
  /** On-device interest scores in [-30, 30], sent with the request and never stored. */
  interestTags: Record<string, number>;
  interestCreators: Record<string, number>;
  seen: Set<string>;
  hiddenPosts: Set<string>;
  hiddenCreators: Set<string>;
  /** Highest content rating this viewer may see (lib/contentRatings.ts); general when unset. */
  maturity?: Maturity;
  /** Posts held out of the feed by open reports until a moderator looks (feedPool.loadHeldPosts). */
  heldPosts?: Set<string>;
  /** The device's interest model: feature key (lib/feedFeatures.ts) → score in [-40, 40]. */
  features?: Record<string, number>;
  /** Posts the viewer recently engaged with on this device: seeds for co-engagement. */
  recent?: Set<string>;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The viewer's interest scores by feature key, from the device model or (older clients) tags/creators. */
export function viewerFeatures(viewer: ViewerContext): Record<string, number> {
  if (viewer.features && Object.keys(viewer.features).length > 0) return viewer.features;
  const out: Record<string, number> = {};
  for (const [t, v] of Object.entries(viewer.interestTags)) out[`t:${t}`] = v;
  for (const [c, v] of Object.entries(viewer.interestCreators)) out[`c:${c}`] = v;
  return out;
}

/** How much the device has learned, 0..1. A new viewer's few signals shouldn't steer the feed hard. */
export function interestConfidence(features: Record<string, number>): number {
  let mass = 0;
  for (const [k, v] of Object.entries(features)) if (!k.startsWith("f:") && !k.startsWith("ai:")) mass += Math.abs(v);
  return clamp(mass / 60, 0, 1);
}

/** Pure: how well a post matches the viewer's interests, roughly -2..2 (0 = nothing known). */
export function interestMatch(p: CreatorPost, features: Record<string, number>): number {
  let sum = 0;
  let tagSum = 0;
  let tagCount = 0;
  for (const key of featureKeys(p)) {
    const v = features[key];
    if (v === undefined) continue;
    const kind = featureKind(key);
    // tanh: the first few points matter most, and one runaway score can't dominate.
    const signal = Math.tanh(v / 12) * FEATURE_WEIGHTS[kind];
    if (kind === "t") { tagSum += signal; tagCount++; } else sum += signal;
  }
  // Several matching hashtags count for more than one, but not linearly.
  if (tagCount > 0) sum += tagSum / Math.sqrt(tagCount);
  return clamp(sum, -2, 2);
}

/** Personal multiplier, about 0.2 to 4.5. Unknown viewers get 1 (plus follows). */
export function affinity(p: CreatorPost, viewer: ViewerContext): number {
  const tags = (p.hashtags ?? []).map((t) => t.toLowerCase());
  let m = 1;
  if (viewer.following.has(p.uid)) m += 0.5;
  if (tags.some((t) => viewer.followedTags.has(t))) m += 0.3;
  const features = viewerFeatures(viewer);
  const confidence = interestConfidence(features);
  m *= Math.exp(clamp(interestMatch(p, features) * 1.1 * Math.max(0.35, confidence), -1.6, 1.6));
  return Math.max(0.15, m);
}

/**
 * Item-to-item co-engagement: for each candidate, how strongly the people who liked it overlap
 * with the people who liked the viewer's seed posts (cosine over liker sets). Seeds are pool posts
 * the viewer liked plus the device's recent engagement. Returns post id → similarity (0 when none).
 */
export function coEngagement(pool: CreatorPost[], viewer: ViewerContext): Map<string, number> {
  const out = new Map<string, number>();
  const seeds: Array<Set<string>> = [];
  for (const p of pool) {
    const likes = Array.isArray(p.likes) ? p.likes : [];
    if (likes.length < 2) continue;
    if ((viewer.uid && likes.includes(viewer.uid)) || viewer.recent?.has(p.id)) seeds.push(new Set(likes));
    if (seeds.length >= 40) break;
  }
  if (seeds.length === 0) return out;
  for (const p of pool) {
    const likes = (Array.isArray(p.likes) ? p.likes : []).filter((u) => u !== viewer.uid);
    if (likes.length === 0) continue;
    let sim = 0;
    for (const seed of seeds) {
      let shared = 0;
      for (const u of likes) if (seed.has(u)) shared++;
      if (shared > 0) sim += shared / Math.sqrt(likes.length * seed.size);
    }
    if (sim > 0) out.set(p.id, sim);
  }
  return out;
}

/** Whether a post may appear in anyone's For You at all. */
export function isRankable(p: CreatorPost, now: number): boolean {
  // Paid series parts play only inside their series (docs/paid-episodes.md).
  if (p.isDraft || p.forYouEligible === false || p.paidMedia === true) return false;
  if (p.expiresAt && new Date(p.expiresAt).getTime() <= now) return false;
  return typeof p.createdAt === "string" && Number.isFinite(new Date(p.createdAt).getTime());
}

export interface Scored {
  post: CreatorPost;
  score: number;
  /** The same post's score with nothing personal in it: quality, freshness and boosts only. */
  discovery?: number;
  /** Whether the viewer is known to like this kind of post (a follow, a matching interest or co-engagement). */
  familiar?: boolean;
}

export function scorePosts(pool: CreatorPost[], viewer: ViewerContext, now: number, exclude: Set<string> = new Set()): Scored[] {
  const day = Math.floor(now / 86_400_000);
  const out: Scored[] = [];
  const co = coEngagement(pool, viewer);
  const features = viewerFeatures(viewer);
  for (const post of pool) {
    if (!isRankable(post, now) || exclude.has(post.id)) continue;
    if (viewer.hiddenPosts.has(post.id) || viewer.hiddenCreators.has(post.uid)) continue;
    // Content ratings: nothing above the viewer's age level, removed, or awaiting approval.
    if (visibleToViewer([post], viewer.maturity ?? "general", viewer.uid).length === 0) continue;
    if (viewer.heldPosts?.has(post.id) && post.uid !== viewer.uid) continue;
    // Each viewer tests a different slice of new posts.
    const base = engagementRate(post) + explorationBonus(post) * explorationDraw(viewer.uid ?? "anon", post.id, day);
    const general = base * freshness(post.createdAt, now) * boostMultiplier(post, now);
    const similar = co.get(post.id) ?? 0;
    let score = general * affinity(post, viewer) * (1 + Math.min(1.5, similar * 1.5));
    let discovery = general;
    if (viewer.seen.has(post.id)) { score *= SEEN_FACTOR; discovery *= SEEN_FACTOR; }
    const familiar = viewer.following.has(post.uid) || similar > 0.05 || interestMatch(post, features) > 0.15;
    out.push({ post, score, discovery, familiar });
  }
  return out.sort((a, b) => b.score - a.score || (a.post.createdAt < b.post.createdAt ? 1 : -1));
}

/** Every DISCOVERY_EVERY-th slot is a discovery slot once the device knows the viewer's taste. */
export const DISCOVERY_EVERY = 5;

/**
 * Picks a page from the ranked list without walls of one creator or one format. With `discover`,
 * every fifth slot goes to the best unfamiliar post by its non-personal score, so new interests
 * can surface (TikTok-style exploration).
 */
export function diversify(ranked: Scored[], pageSize: number, opts: { discover?: boolean } = {}): CreatorPost[] {
  const window = ranked.slice(0, Math.max(pageSize * 4, 40));
  const explore = opts.discover
    ? ranked.filter((c) => !c.familiar).sort((a, b) => (b.discovery ?? 0) - (a.discovery ?? 0)).slice(0, 30)
    : [];
  const page: CreatorPost[] = [];
  const taken = new Set<string>();
  const perAuthor = new Map<string, number>();
  const pick = (from: Scored[], value: (c: Scored) => number) => {
    const prev = page[page.length - 1];
    const prev2 = page[page.length - 2];
    let best = -1;
    let bestScore = -Infinity;
    from.forEach((c, i) => {
      if (taken.has(c.post.id)) return;
      let s = value(c) * Math.pow(0.55, perAuthor.get(c.post.uid) ?? 0);
      if (prev && prev.uid === c.post.uid) s *= 0.25;
      if (prev && prev2 && prev.mediaType === c.post.mediaType && prev2.mediaType === c.post.mediaType) s *= 0.9;
      if (s > bestScore) { bestScore = s; best = i; }
    });
    return best;
  };
  while (page.length < pageSize) {
    const discoverySlot = explore.length > 0 && page.length % DISCOVERY_EVERY === DISCOVERY_EVERY - 1;
    let chosen: Scored | undefined;
    if (discoverySlot) {
      const i = pick(explore, (c) => c.discovery ?? 0);
      if (i >= 0) chosen = explore[i];
    }
    if (!chosen) {
      const i = pick(window, (c) => c.score);
      if (i < 0) break;
      chosen = window[i];
    }
    taken.add(chosen.post.id);
    page.push(chosen.post);
    perAuthor.set(chosen.post.uid, (perAuthor.get(chosen.post.uid) ?? 0) + 1);
  }
  return page;
}

export function rankForYou(pool: CreatorPost[], viewer: ViewerContext, opts: { now: number; pageSize: number; exclude: Set<string> }) {
  const ranked = scorePosts(pool, viewer, opts.now, opts.exclude);
  // Discovery only matters once there is a taste to escape from.
  const discover = interestConfidence(viewerFeatures(viewer)) >= 0.3;
  const posts = diversify(ranked, opts.pageSize, { discover });
  return { posts, exhausted: ranked.length <= posts.length };
}

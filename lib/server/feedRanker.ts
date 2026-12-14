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
 *  4. PERSONAL: follows, followed hashtags, and the viewer's own on-device interests (sent per request,
 *     never stored) tilt the ranking; hidden creators/posts are removed; already-seen posts sink.
 *  5. BOOSTS do exactly what is sold: "N× ranking" while active.
 *  6. VARIETY: a page never runs the same creator back to back and spreads creators and formats out.
 */
import type { CreatorPost } from "@/types";
import { visibleToViewer, type Maturity } from "@/lib/contentRatings";
import { BOOST_TIERS } from "@/lib/boostConfig";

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
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function affinity(p: CreatorPost, viewer: ViewerContext): number {
  const tags = (p.hashtags ?? []).map((t) => t.toLowerCase());
  let m = 1;
  if (viewer.following.has(p.uid)) m += 0.5;
  if (tags.some((t) => viewer.followedTags.has(t))) m += 0.3;
  const creator = clamp(viewer.interestCreators[p.uid] ?? 0, -30, 30) / 30;
  const tagScore = clamp(tags.reduce((s, t) => s + clamp(viewer.interestTags[t] ?? 0, -30, 30), 0) / 30, -2, 2);
  m += clamp(creator * 0.45 + tagScore * 0.2, -0.6, 0.6);
  return Math.max(0.2, m);
}

/** Whether a post may appear in anyone's For You at all. */
export function isRankable(p: CreatorPost, now: number): boolean {
  // Paid series parts play only inside their series (docs/paid-episodes.md).
  if (p.isDraft || p.forYouEligible === false || p.paidMedia === true) return false;
  if (p.expiresAt && new Date(p.expiresAt).getTime() <= now) return false;
  return typeof p.createdAt === "string" && Number.isFinite(new Date(p.createdAt).getTime());
}

export interface Scored { post: CreatorPost; score: number }

export function scorePosts(pool: CreatorPost[], viewer: ViewerContext, now: number, exclude: Set<string> = new Set()): Scored[] {
  const day = Math.floor(now / 86_400_000);
  const out: Scored[] = [];
  for (const post of pool) {
    if (!isRankable(post, now) || exclude.has(post.id)) continue;
    if (viewer.hiddenPosts.has(post.id) || viewer.hiddenCreators.has(post.uid)) continue;
    // Content ratings: nothing above the viewer's age level, removed, or awaiting approval.
    if (visibleToViewer([post], viewer.maturity ?? "general", viewer.uid).length === 0) continue;
    if (viewer.heldPosts?.has(post.id) && post.uid !== viewer.uid) continue;
    // Each viewer tests a different slice of new posts.
    const base = engagementRate(post) + explorationBonus(post) * explorationDraw(viewer.uid ?? "anon", post.id, day);
    let score = base * freshness(post.createdAt, now) * affinity(post, viewer) * boostMultiplier(post, now);
    if (viewer.seen.has(post.id)) score *= SEEN_FACTOR;
    out.push({ post, score });
  }
  return out.sort((a, b) => b.score - a.score || (a.post.createdAt < b.post.createdAt ? 1 : -1));
}

/** Picks a page from the ranked list without walls of one creator or one format. */
export function diversify(ranked: Scored[], pageSize: number): CreatorPost[] {
  const window = ranked.slice(0, Math.max(pageSize * 4, 40));
  const page: CreatorPost[] = [];
  const perAuthor = new Map<string, number>();
  while (page.length < pageSize && window.length > 0) {
    const prev = page[page.length - 1];
    const prev2 = page[page.length - 2];
    let best = 0;
    let bestScore = -Infinity;
    window.forEach((c, i) => {
      let s = c.score * Math.pow(0.55, perAuthor.get(c.post.uid) ?? 0);
      if (prev && prev.uid === c.post.uid) s *= 0.25;
      if (prev && prev2 && prev.mediaType === c.post.mediaType && prev2.mediaType === c.post.mediaType) s *= 0.9;
      if (s > bestScore) { bestScore = s; best = i; }
    });
    const [chosen] = window.splice(best, 1);
    page.push(chosen.post);
    perAuthor.set(chosen.post.uid, (perAuthor.get(chosen.post.uid) ?? 0) + 1);
  }
  return page;
}

export function rankForYou(pool: CreatorPost[], viewer: ViewerContext, opts: { now: number; pageSize: number; exclude: Set<string> }) {
  const ranked = scorePosts(pool, viewer, opts.now, opts.exclude);
  const posts = diversify(ranked, opts.pageSize);
  return { posts, exhausted: ranked.length <= posts.length };
}

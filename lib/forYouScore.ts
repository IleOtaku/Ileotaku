/** Pure For You score, shared by the client and server; no Firebase browser SDK. */
import type { CreatorPost } from "@/types";
import { BOOST_TIERS } from "./boostConfig";

export type ScoreInput = Pick<
  CreatorPost,
  | "uid"
  | "likes"
  | "commentCount"
  | "viewCount"
  | "watchTime"
  | "createdAt"
  | "boostLevel"
  | "boostExpiresAt"
  | "replayCount"
  | "profileVisitsFromPost"
  | "shareCount"
  | "bookmarkCount"
  | "isVerified"
  | "isFoundingCreator"
  | "isPlatinum"
  | "mediaType"
  // Beta feedback (feed ranking by verification tier): the tier-specific fields
  // calculateForYouScore's verificationBoost term needs, beyond the flat isVerified it already had.
  | "isFounder"
  | "isAdmin"
  | "verifiedType"
  | "hashtags"
>;

/** Per-viewer signals calculateForYouScore can't derive from the post document alone — see the
 * function's own doc comment for why these are a separate optional argument rather than fields on
 * the post itself. */
export interface ForYouUserContext {
  /** Does the viewer follow this post's author? */
  followsAuthor?: boolean;
  /** Has the viewer interacted with this post before? Approximated as "already liked it" — the
   * one prior-interaction signal already sitting on the post doc (`likes`) with no extra read;
   * there's no reverse index today from a viewer to every author they've ever engaged with, which
   * a true "interacted with this AUTHOR before" check would need across the author's other posts. */
  hasInteractedBefore?: boolean;
  /** Hashtag sprint: lowercased tags this viewer follows (users/{uid}/followedTags). A post
   * carrying any of them gets a flat ranking boost — same "second pass on the shared score" shape
   * as followsAuthor/hasInteractedBefore, since which tags a given viewer follows is exactly the
   * kind of per-viewer signal the stored forYouScore can't bake in. */
  followedTags?: string[];
  /** Device-local watched/liked topics and creators; no server profile needed. */
  interestTags?: Record<string, number>;
  interestCreators?: Record<string, number>;
}

/**
 * Ranking score behind the For You feed (Sprint "Polish-2" Part 8). Four components:
 *  - engagementScore: raw activity on the post, likes/comments/shares/bookmarks/views/watch
 *    time/replays/profile-visits, each weighted by how strong a "this person actually cared"
 *    signal it is (a share counts for far more than a bare view).
 *  - qualityScore: flat bonuses for trust/production signals — a verified or founding-creator
 *    author, Platinum status, and richer media (video over images over text).
 *  - relationshipScore: THIS viewer's own relationship to the post — do they follow the author,
 *    have they engaged with it before. Optional and 0 by default (see ForYouUserContext) since
 *    every call site that WRITES a post's stored forYouScore (createPost, likePost,
 *    incrementViewCount, trackWatchTime, boostPost/expireBoosts) has no specific viewer in mind —
 *    Firestore's `orderBy("forYouScore", "desc")` needs one shared score per post. getForYouFeed()
 *    applies the real per-viewer relationship boost as a second pass on top of that shared score
 *    (see its own doc comment) rather than baking a single viewer's context into the stored value.
 *  - recencyBonus: a flat top-up for anything under 6 hours old, on top of the age-based decay
 *    below, so a brand-new post doesn't need to out-engage a slower-decaying older one just to
 *    surface at all in its first couple of hours.
 * The engagement+quality+relationship+recency sum is divided by an age-based "gravity" term — the
 * same shape as Hacker News's ranking formula — so a post needs proportionally more engagement to
 * stay near the top the older it gets. An active boost then multiplies the whole decayed score,
 * which is intentional: boosting only *pays off* on a post that's already earning some genuine
 * engagement, rather than guaranteeing top placement outright.
 */
export function calculateForYouScore(post: ScoreInput, userContext?: ForYouUserContext): number {
  const ageHours = Math.max(0, (Date.now() - new Date(post.createdAt).getTime()) / 3_600_000);

  const engagementScore =
    post.likes.length * 3 +
    post.commentCount * 8 +
    (post.shareCount ?? 0) * 12 +
    (post.bookmarkCount ?? 0) * 6 +
    post.viewCount * 0.5 +
    post.watchTime * 0.1 +
    (post.replayCount ?? 0) * 4 +
    (post.profileVisitsFromPost ?? 0) * 10;

  const qualityScore =
    (post.isFoundingCreator ? 10 : 0) +
    (post.mediaType === "video" ? 8 : 0) +
    (post.mediaType === "image" || post.mediaType === "images" ? 4 : 0);

  // Beta feedback: feed ranking by verification tier — "verified users always get engagements...
  // Gold verified every user sees his posts, purple is seen by majority too, blue by their
  // followers and a small % outside that, white by their followers and a little % outside that,
  // then unverified gets pushed to mostly the following page only." A literal
  // audience-percentage simulation isn't something this scoring model can express (it ranks a
  // shared candidate pool, it doesn't independently decide each viewer's odds of seeing a post),
  // so this applies the spirit of the ask as a straightforward ranking boost matching the
  // fixed-tier priority order already established in lib/verification.ts's getVerificationBadge —
  // absorbing the old flat isVerified/isPlatinum bonuses qualityScore used to add on its own,
  // rather than double-counting them here too.
  const verificationBoost = post.isFounder
    ? 50 // Founder — highest reach
    : post.isAdmin
      ? 30 // Admin
      : post.verifiedType === "publisher"
        ? 25 // Verified Publisher
        : post.verifiedType === "creator"
          ? 20 // Verified Creator
          : post.isVerified
            ? 10 // General verified
            : 0; // Unverified

  const platinumBoost = post.isPlatinum ? 8 : 0;

  const relationshipScore = (userContext?.followsAuthor ? 25 : 0) + (userContext?.hasInteractedBefore ? 10 : 0);

  const followedTagBoost =
    userContext?.followedTags?.length && post.hashtags?.some((t) => userContext.followedTags!.includes(t)) ? 15 : 0;

  const affinity = userContext ? Math.max(-40, Math.min(40,
    (userContext.interestCreators?.[post.uid] ?? 0) * 1.3 +
    (post.hashtags ?? []).reduce((sum, tag) => sum + (userContext.interestTags?.[tag.toLowerCase()] ?? 0), 0) * 0.8
  )) : 0;

  const recencyBonus = ageHours < 2 ? 50 : ageHours < 6 ? 20 : 0;

  const decay = Math.pow(ageHours + 2, 1.2);

  const boostActive =
    post.boostLevel > 0 && !!post.boostExpiresAt && new Date(post.boostExpiresAt).getTime() > Date.now();
  const boostMultiplier = boostActive ? BOOST_TIERS[post.boostLevel as 1 | 2 | 3].multiplier : 1;

  const baseScore =
    ((engagementScore +
      qualityScore +
      relationshipScore +
      followedTagBoost +
      recencyBonus +
      verificationBoost +
      platinumBoost +
      affinity) /
      decay) *
    boostMultiplier;

  return Math.round(baseScore);
}

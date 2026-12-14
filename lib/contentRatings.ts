/**
 * Content ratings for feed posts (AI Shorts included) and animations, shared by the browser and
 * the server. One scale, three levels:
 *
 * - general:  fine for everyone on the platform (13+), signed-out visitors included.
 * - mature:   18+ by the viewer's locked date of birth (strong violence, horror, sexual themes,
 *             strong language). Never shown signed out.
 * - explicit: only for adults whose ID an admin has checked AND who switched explicit content on
 *             (lib/agePolicy.ts canSeeExplicit, the same test as R-rated series).
 *
 * Creators pick the rating. Anything above general goes into the admin moderation queue; explicit
 * posts stay hidden from everyone but their author until an admin approves them. Only an admin
 * can lower a rating, and an admin's rating is locked. Comics and novels keep their admin-set
 * G/PG/PG-13/R scale (lib/ageGate.ts); R maps to explicit here.
 */
import { canSeeExplicit, isAdultByAge, type AgeFields } from "./agePolicy";

export type Maturity = "general" | "mature" | "explicit";
export const MATURITY_LEVELS: Maturity[] = ["general", "mature", "explicit"];

export const MATURITY_LABEL: Record<Maturity, string> = {
  general: "General",
  mature: "Mature 18+",
  explicit: "Explicit 18+",
};

export const MATURITY_HELP: Record<Maturity, string> = {
  general: "Fine for everyone 13 and over.",
  mature: "Strong violence, horror, sexual themes or strong language. Only shown to signed-in adults.",
  explicit: "Graphic sexual content or extreme gore. Only for ID-checked adults who turned it on; an admin approves it first.",
};

/** Review state of a rated post or series. Unset means general and never queued. */
export type MaturityReview = "pending" | "approved";

const RANK: Record<Maturity, number> = { general: 0, mature: 1, explicit: 2 };

export function isMaturity(value: unknown): value is Maturity {
  return value === "general" || value === "mature" || value === "explicit";
}

export function maturityRank(level: Maturity): number {
  return RANK[level];
}

/** A missing or unknown value is general: every post made before ratings existed. */
export function asMaturity(value: unknown): Maturity {
  return isMaturity(value) ? value : "general";
}

/** The highest level this viewer may see. Signed out, or no confirmed date of birth: general. */
export function viewerMaturity(profile: AgeFields | null | undefined, now: number = Date.now()): Maturity {
  if (!profile) return "general";
  if (canSeeExplicit(profile)) return "explicit";
  if (isAdultByAge(profile, now)) return "mature";
  return "general";
}

export function allows(viewer: Maturity, content: Maturity): boolean {
  return RANK[content] <= RANK[viewer];
}

/** What a creator may rate their own work. Explicit needs an admin-checked adult, so a minor can
 * never publish it; anyone may mark their work general or mature. */
export function authorMayRate(level: Maturity, profile: AgeFields | null | undefined): boolean {
  if (level !== "explicit") return true;
  return typeof profile?.adultVerifiedAt === "string" && profile.adultVerifiedAt.length > 0;
}

export interface RatedPost {
  uid?: unknown;
  maturity?: unknown;
  maturityReview?: unknown;
  moderationRemovedAt?: unknown;
}

export function postMaturity(post: RatedPost | null | undefined): Maturity {
  return asMaturity(post?.maturity);
}

/** Removed by a moderator: hidden from everyone, its author included (they get a notice). */
export function isRemoved(post: RatedPost | null | undefined): boolean {
  return typeof post?.moderationRemovedAt === "string" && post.moderationRemovedAt.length > 0;
}

/** Explicit posts are hidden until an admin approves them. Mature posts show while queued. */
export function awaitingApproval(post: RatedPost | null | undefined): boolean {
  return postMaturity(post) === "explicit" && post?.maturityReview !== "approved";
}

export type PostVisibility = "visible" | "too_young" | "sign_in" | "verify" | "pending" | "removed";

/**
 * Whether a viewer may see a post, and if not, why (drives the cover's message). The author always
 * sees their own post (with a review notice), and admins see everything.
 */
export function postVisibility(
  post: RatedPost | null | undefined,
  viewer: { uid?: string | null; profile?: (AgeFields & { isAdmin?: boolean | null }) | null } = {},
  now: number = Date.now()
): PostVisibility {
  const own = typeof viewer.uid === "string" && viewer.uid.length > 0 && post?.uid === viewer.uid;
  const admin = viewer.profile?.isAdmin === true;
  if (isRemoved(post)) return admin ? "visible" : "removed";
  if (own || admin) return "visible";
  if (awaitingApproval(post)) return "pending";
  const level = postMaturity(post);
  if (allows(viewerMaturity(viewer.profile, now), level)) return "visible";
  if (!viewer.uid) return "sign_in";
  if (level === "explicit" && isAdultByAge(viewer.profile, now)) return "verify";
  return "too_young";
}

/** Server-side filter for feed pages: only what this viewer may see, nothing removed or held. */
export function visibleToViewer<T extends RatedPost>(posts: T[], viewer: Maturity, viewerUid?: string): T[] {
  return posts.filter((post) => {
    if (isRemoved(post)) return false;
    if (viewerUid && post.uid === viewerUid) return true;
    if (awaitingApproval(post)) return false;
    return allows(viewer, postMaturity(post));
  });
}

/* ------------------------------ animations ------------------------------ */

/** Older animation series stored "all" | "13+" | "16+" | "18+"; 16+ and 18+ now mean mature. */
export function animationMaturity(series: { maturity?: unknown; contentRating?: unknown } | null | undefined): Maturity {
  if (isMaturity(series?.maturity)) return series.maturity;
  return series?.contentRating === "16+" || series?.contentRating === "18+" ? "mature" : "general";
}

/** Keeps the old field readable by older app builds. */
export function legacyAnimationRating(level: Maturity): "all" | "18+" {
  return level === "general" ? "all" : "18+";
}

/* ------------------------------ series ------------------------------ */

export function seriesMaturity(series: { ageRating?: unknown } | null | undefined): Maturity {
  return series?.ageRating === "R" ? "explicit" : "general";
}

/* ------------------------------ moderation ------------------------------ */

/** Pending reports from this many different people hold a post out of For You until reviewed. */
export const REPORT_HOLD_THRESHOLD = 3;

/** Report reasons that are about the content itself (counted toward the hold). */
export const CONTENT_REPORT_REASONS = ["wrong_rating", "inappropriate", "underage"] as const;

/** Why a viewer can't see a post, in plain words for the cover. */
export function visibilityMessage(v: PostVisibility, level: Maturity): { title: string; body: string } {
  switch (v) {
    case "sign_in":
      return { title: MATURITY_LABEL[level], body: "Sign in to see this post. It's only shown to adults." };
    case "too_young":
      return { title: MATURITY_LABEL[level], body: "This post is rated for adults only." };
    case "verify":
      return { title: MATURITY_LABEL[level], body: "Explicit posts are only shown to adults whose ID we've checked and who've turned explicit content on in Settings." };
    case "pending":
      return { title: "Under review", body: "This post is waiting for a moderator." };
    case "removed":
      return { title: "Removed", body: "A moderator removed this post for breaking our content rules." };
    default:
      return { title: "", body: "" };
  }
}

import type { CreatorPost } from "@/types";

export interface PostAnalytics {
  viewers: number;
  likes: number;
  comments: number;
  shares: number;
  reposts: number;
  saves: number;
  profileVisits: number;
  tips: number;
  /** Likes, comments, shares, reposts and saves per viewer, 0–1 (can exceed 1 in theory). */
  engagementRate: number;
  /** Videos only. */
  avgWatchSeconds: number | null;
  /** Videos only: share of viewers who watched at least 80%. */
  completionRate: number | null;
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** A creator's view of one post, from the counters the server keeps (app/api/feed/engage). */
export function postAnalytics(post: Partial<CreatorPost> & { uniqueViewers?: number }): PostAnalytics {
  const likes = Array.isArray(post.likes) ? post.likes.length : 0;
  const viewers = Math.max(n(post.uniqueViewers ?? post.viewCount), likes);
  const comments = n(post.commentCount);
  const shares = n(post.shareCount);
  const reposts = n(post.repostCount);
  const saves = n(post.bookmarkCount);
  const isVideo = post.mediaType === "video";
  return {
    viewers,
    likes,
    comments,
    shares,
    reposts,
    saves,
    profileVisits: n(post.profileVisitsFromPost),
    tips: n(post.tipCount),
    engagementRate: viewers > 0 ? (likes + comments + shares + reposts + saves) / viewers : 0,
    avgWatchSeconds: isVideo ? (viewers > 0 ? n(post.watchTime) / viewers : 0) : null,
    completionRate: isVideo ? (viewers > 0 ? Math.min(1, n(post.completedViews) / viewers) : 0) : null,
  };
}

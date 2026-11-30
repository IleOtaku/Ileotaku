"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Hash, Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";
import { getPostsByHashtag } from "@/lib/creatorFeed";
import { followTag, getTagStats, isFollowingTag, unfollowTag, type TagStats } from "@/lib/tags";
import { cn } from "@/lib/utils";
import type { CreatorPost } from "@/types";
import CreatorPostsViewer from "@/components/creator/CreatorPostsViewer";
import PostGridCard from "@/components/creator/PostGridCard";
import { formatCount } from "@/lib/formatCount";

export interface HashtagFeedClientProps {
  tag: string;
}

/** Beta feedback: "add ... hashtags to feed" — the destination a #hashtag token (MentionText)
 * links to. Deliberately its own simple, non-paginated list rather than a third mode bolted onto
 * FeedClient's already-intricate forYou/following pagination state — a single tag's results are
 * small enough (see getPostsByHashtag's own cap) that true pagination isn't needed here. */
export default function HashtagFeedClient({ tag }: HashtagFeedClientProps) {
  const { user } = useAuth();
  const [posts, setPosts] = useState<CreatorPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<TagStats>({ tag, postCount: 0, followCount: 0 });
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [following, setFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getPostsByHashtag(tag).then((result) => {
      if (!cancelled) {
        setPosts(result);
        setLoading(false);
      }
    });
    getTagStats(tag).then((s) => !cancelled && setStats(s));
    return () => {
      cancelled = true;
    };
  }, [tag]);

  useEffect(() => {
    if (!user) {
      setFollowing(false);
      return;
    }
    let cancelled = false;
    isFollowingTag(user.uid, tag).then((v) => !cancelled && setFollowing(v));
    return () => {
      cancelled = true;
    };
  }, [user, tag]);

  async function toggleFollow() {
    if (!user || followBusy) return;
    setFollowBusy(true);
    const wasFollowing = following;
    setFollowing(!wasFollowing);
    setStats((s) => ({ ...s, followCount: Math.max(0, s.followCount + (wasFollowing ? -1 : 1)) }));
    try {
      if (wasFollowing) await unfollowTag(user.uid, tag);
      else await followTag(user.uid, tag);
    } catch {
      setFollowing(wasFollowing);
      setStats((s) => ({ ...s, followCount: Math.max(0, s.followCount + (wasFollowing ? 1 : -1)) }));
      toast.error("Couldn't update that follow.");
    } finally {
      setFollowBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <Link href="/feed" className="mb-4 flex items-center gap-1.5 font-noto text-sm text-muted hover:text-text">
        <ArrowLeft className="h-4 w-4" /> Back to feed
      </Link>
      <div className="mb-6 flex items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-1.5 font-cinzel text-2xl text-gold">
            <Hash className="h-6 w-6" />
            {tag}
          </h1>
          <p className="mt-1 font-noto text-xs text-muted">
            {formatCount(Math.max(stats.postCount, posts.length))} post{Math.max(stats.postCount, posts.length) === 1 ? "" : "s"}
            {stats.followCount > 0 && ` · ${stats.followCount.toLocaleString()} follower${stats.followCount === 1 ? "" : "s"}`}
          </p>
        </div>
        {user && (
          <button
            type="button"
            onClick={toggleFollow}
            disabled={followBusy}
            className={cn(
              "shrink-0 rounded-full px-4 py-2 font-syne text-xs font-semibold transition-colors disabled:opacity-60",
              following ? "border border-bg4 text-muted hover:border-clay hover:text-clay" : "bg-clay text-ivory hover:bg-clay2"
            )}
          >
            {following ? "Following" : "Follow tag"}
          </button>
        )}
      </div>
      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted" />
        </div>
      ) : posts.length === 0 ? (
        <p className="py-16 text-center font-noto text-sm text-muted">No posts tagged #{tag} yet.</p>
      ) : (
        <div className="grid grid-cols-3 gap-0.5">
          {posts.map((post, i) => (
            <PostGridCard key={post.id} post={post} onClick={() => setViewerIndex(i)} />
          ))}
        </div>
      )}
      {viewerIndex !== null && (
        <CreatorPostsViewer posts={posts} startIndex={viewerIndex} title={`#${tag}`} onClose={() => setViewerIndex(null)} />
      )}
    </div>
  );
}

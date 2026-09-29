"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Flame } from "lucide-react";
import PostComposer from "@/components/feed/PostComposer";
import CreatorPostsViewer from "@/components/creator/CreatorPostsViewer";
import PostGridCard from "@/components/creator/PostGridCard";
import { EmptyState, Skeleton } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { getPostsByCreator } from "@/lib/creatorFeed";
import type { CreatorPost } from "@/types";

/** Profile page's Posts tab: the signed-in user's own feed posts, or a nudge to become a
 * creator when they aren't one — a non-creator has nothing to post and no posts to show. */
export default function ProfilePostsTab() {
  const { user, profile } = useAuth();
  const [posts, setPosts] = useState<CreatorPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const canPost = profile?.isCreator === true || profile?.isPublisher === true;
  const pinnedIds = profile?.pinnedPosts ?? [];
  const orderedPosts = [...posts].sort((a, b) => Number(pinnedIds.includes(b.id)) - Number(pinnedIds.includes(a.id)));
  const pinnedCount = orderedPosts.filter((p) => pinnedIds.includes(p.id)).length;

  useEffect(() => {
    if (!user || !canPost) {
      setLoading(false);
      return;
    }
    setLoading(true);
    getPostsByCreator(user.uid)
      .then(setPosts)
      .finally(() => setLoading(false));
  }, [user, canPost]);

  if (!canPost) {
    return (
      <EmptyState
        icon={<Flame className="h-6 w-6 text-muted" />}
        title="Become a creator to start posting"
        description="Activate a creator account to share updates, previews, and announcements with your followers."
        action={
          <Link href="/creator" className="btn-primary">
            Go to Creator Studio
          </Link>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PostComposer
        onPosted={() => {
          if (user) getPostsByCreator(user.uid).then(setPosts);
        }}
      />
      {loading ? (
        <div className="flex flex-col gap-3">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-32 w-full rounded-2xl" />
          ))}
        </div>
      ) : posts.length === 0 ? (
        <EmptyState title="No posts yet" description="Share your first update above." />
      ) : (
        <div>
          {pinnedCount > 0 && <p className="mb-1.5 font-syne text-xs font-semibold text-muted">📌 Pinned</p>}
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
            {orderedPosts.map((post, i) => (
              <PostGridCard key={post.id} post={post} pinned={pinnedIds.includes(post.id)} onClick={() => setViewerIndex(i)} />
            ))}
          </div>
        </div>
      )}

      {viewerIndex !== null && (
        <CreatorPostsViewer posts={orderedPosts} startIndex={viewerIndex} onClose={() => setViewerIndex(null)} />
      )}
    </div>
  );
}

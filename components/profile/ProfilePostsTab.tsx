"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Flame } from "lucide-react";
import PostComposer from "@/components/feed/PostComposer";
import CreatorPostsViewer from "@/components/creator/CreatorPostsViewer";
import PostGridCard from "@/components/creator/PostGridCard";
import { EmptyState, Skeleton } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { getPostsByCreator, getRepostsByUser } from "@/lib/creatorFeed";
import type { CreatorPost } from "@/types";

/** Profile page's Posts tab: the signed-in user's own feed posts, or a nudge to become a
 * creator when they aren't one — a non-creator has nothing to post and no posts to show. */
/** Your own reposts, as a grid that opens the swipeable viewer. */
function MyReposts({ uid }: { uid: string }) {
  const [reposts, setReposts] = useState<CreatorPost[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    void getRepostsByUser(uid).then((list) => active && setReposts(list));
    return () => { active = false; };
  }, [uid]);
  if (reposts === null) {
    return <div className="grid grid-cols-3 gap-1.5">{[0, 1, 2].map((i) => <Skeleton key={i} className="aspect-[3/4] w-full rounded-none" />)}</div>;
  }
  if (reposts.length === 0) {
    return <EmptyState title="No reposts yet" description="Tap Share → Repost on any post to share it with your followers." />;
  }
  return (
    <>
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
        {reposts.map((post, i) => <PostGridCard key={post.id} post={post} onClick={() => setViewerIndex(i)} />)}
      </div>
      {viewerIndex !== null && <CreatorPostsViewer posts={reposts} startIndex={viewerIndex} title="Your reposts" onClose={() => setViewerIndex(null)} />}
    </>
  );
}

export default function ProfilePostsTab() {
  const [view, setView] = useState<"posts" | "reposts">("posts");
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

  const switcher = user && (
    <div className="flex gap-1 self-start rounded-full bg-bg3 p-1">
      {(["posts", "reposts"] as const).map((v) => (
        <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
          className={`rounded-full px-4 py-1.5 font-syne text-xs font-semibold capitalize ${view === v ? "bg-clay text-ivory" : "text-muted hover:text-text"}`}>
          {v}
        </button>
      ))}
    </div>
  );

  if (user && view === "reposts") {
    return (
      <div className="flex flex-col gap-4">
        {switcher}
        <MyReposts uid={user.uid} />
      </div>
    );
  }

  if (!canPost) {
    return (
      <div className="flex flex-col gap-4">
        {switcher}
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
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {switcher}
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

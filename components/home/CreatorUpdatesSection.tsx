"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MessageSquareText } from "lucide-react";
import FeedPostCard from "@/components/feed/FeedPostCard";
import { Skeleton } from "@/components/ui";
import { getPosts } from "@/lib/creatorFeed";
import type { CreatorPost } from "@/types";

const PREVIEW_COUNT = 3;

/** Home page preview of the Creator Feed for signed-in users — the latest few posts from any
 * creator, each a real FeedPostCard (so liking/sharing/reporting work right from the home page
 * too), with "View All" linking to the full /feed. Renders nothing once loaded if there simply
 * aren't any posts yet, rather than showing an empty section. */
export default function CreatorUpdatesSection() {
  const [posts, setPosts] = useState<CreatorPost[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getPosts(PREVIEW_COUNT)
      .then((page) => {
        if (!cancelled) setPosts(page.posts);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-32 w-full rounded-2xl" />
        ))}
      </div>
    );
  }

  if (posts.length === 0) {
    return (
      <div className="flex min-w-0 flex-col items-center gap-3 rounded-3xl border border-dashed border-gold/25 bg-gradient-to-br from-gold/5 to-bg2 px-5 py-10 text-center">
        <MessageSquareText className="h-8 w-8 text-gold" />
        <p className="font-cinzel text-lg text-text">The conversation starts here</p>
        <p className="max-w-sm font-noto text-xs leading-relaxed text-muted">Creators are sharing art, chapters and ideas. Be part of the next update.</p>
        <Link href="/feed" className="rounded-full bg-clay px-4 py-2 font-syne text-xs font-semibold text-ivory">Explore creator posts</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      {posts.map((post) => (
        <FeedPostCard key={post.id} post={post} />
      ))}
    </div>
  );
}

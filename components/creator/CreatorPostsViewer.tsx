"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import TikTokFeedItem from "@/components/feed/TikTokFeedItem";
import { useAuth } from "@/hooks/useAuth";
import { subscribeToSavedPostIds } from "@/lib/creatorFeed";
import { SLIDE_WINDOW, useActiveSlide } from "@/hooks/useActiveSlide";
import type { CreatorPost } from "@/types";

export interface CreatorPostsViewerProps {
  posts: CreatorPost[];
  startIndex: number;
  onClose: () => void;
  /** Shown at the top, e.g. "#afrofuturism" or a sound's name. */
  title?: string;
}

/**
 * Full-screen, swipeable viewer for a collection of posts (a profile, a sound, a hashtag), like
 * TikTok's: tap a tile and keep scrolling through the rest. Reuses the feed's own slide, so likes,
 * comments, sharing, gestures and video controls all work the same. The phone's Back button and
 * Escape close it.
 */
export default function CreatorPostsViewer({ posts: initialPosts, startIndex, onClose, title }: CreatorPostsViewerProps) {
  const { user } = useAuth();
  const containerRef = useRef<HTMLDivElement>(null);
  const activeSlide = useActiveSlide(containerRef);
  const [posts, setPosts] = useState(initialPosts);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({ top: startIndex * el.clientHeight });
    // Only jump to the tapped tile once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!user) return;
    return subscribeToSavedPostIds(user.uid, setSavedIds);
  }, [user]);

  // Back (phone gesture or browser button) closes the viewer instead of leaving the page.
  useEffect(() => {
    window.history.pushState({ ileotakuViewer: true }, "");
    const onPop = () => onCloseRef.current();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") window.history.back();
      const el = containerRef.current;
      if (!el) return;
      if (e.key === "ArrowDown") el.scrollBy({ top: el.clientHeight, behavior: "smooth" });
      if (e.key === "ArrowUp") el.scrollBy({ top: -el.clientHeight, behavior: "smooth" });
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[200] bg-black" role="dialog" aria-label={title ? `Posts: ${title}` : "Posts"}>
      <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-3 px-3 pt-3">
        <button
          type="button"
          onClick={() => window.history.back()}
          aria-label="Back"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        {title && <p className="truncate font-syne text-sm font-semibold text-white drop-shadow">{title}</p>}
      </div>
      <div ref={containerRef} data-feed-scroll className="h-full w-full snap-y snap-mandatory overflow-y-scroll [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {posts.map((post, index) => Math.abs(index - activeSlide) > SLIDE_WINDOW ? (
          <div key={post.id} data-feed-index={index} aria-hidden className="h-full w-full snap-start snap-always bg-black" />
        ) : (
          <div key={post.id} className="contents" data-feed-index={index}>
          <TikTokFeedItem
            post={post}
            isSaved={savedIds.has(post.id)}
            onDeleted={(id) => setPosts((prev) => {
              const next = prev.filter((p) => p.id !== id);
              if (next.length === 0) window.history.back();
              return next;
            })}
          />
          </div>
        ))}
      </div>
    </div>
  );
}

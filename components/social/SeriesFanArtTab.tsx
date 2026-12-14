"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Loader2, Palette, Star } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { featureFanArt, getFanArtForSeries } from "@/lib/creatorFeed";
import { postVisibility } from "@/lib/contentRatings";
import type { CreatorPost } from "@/types";

/** Missing Features sprint, Part 13 — Fan Art tab on a series detail page. The series' own
 * creator can feature a submission (⭐ badge, sorts to the top); anyone signed in gets a
 * "Submit Fan Art" link into the feed composer with this series pre-tagged via a query param
 * PostComposer/FeedClient reads (see FeedClient's fanart query-param handling). */
export default function SeriesFanArtTab({ workId, authorId }: { workId: string; authorId: string }) {
  const { user, profile } = useAuth();
  const [posts, setPosts] = useState<CreatorPost[] | null>(null);
  const isSeriesAuthor = user?.uid === authorId;

  useEffect(() => {
    getFanArtForSeries(workId).then(setPosts);
  }, [workId]);

  async function handleFeature(postId: string) {
    if (!user) return;
    try {
      await featureFanArt(postId, user.uid);
      setPosts((prev) => prev?.map((p) => (p.id === postId ? { ...p, isFeaturedFanArt: true } : p)) ?? null);
      toast.success("Fan art featured!");
    } catch {
      toast.error("Couldn't feature this fan art.");
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="font-syne text-sm font-semibold text-text">Fan Art ({posts?.length ?? 0})</p>
        <Link href={`/feed?fanart=${workId}`} className="flex items-center gap-1.5 font-noto text-xs font-semibold text-gold hover:underline">
          <Palette className="h-3.5 w-3.5" /> Submit Fan Art
        </Link>
      </div>

      {posts === null ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted" />
        </div>
      ) : posts.length === 0 ? (
        <p className="py-10 text-center font-noto text-sm text-muted">No fan art submitted yet — be the first!</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {posts.filter((post) => postVisibility(post, { uid: user?.uid ?? null, profile }) === "visible").map((post) => (
            <Link key={post.id} href={`/feed/${post.id}`} className="group relative aspect-square overflow-hidden rounded-xl bg-bg3">
              {post.attachments?.[0] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img loading="lazy" src={post.attachments[0]} alt="" className="h-full w-full object-cover transition-transform group-hover:scale-105" />
              )}
              {post.isFeaturedFanArt && (
                <span className="absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-gold">
                  <Star className="h-3.5 w-3.5 fill-current" />
                </span>
              )}
              {isSeriesAuthor && !post.isFeaturedFanArt && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    handleFeature(post.id);
                  }}
                  className="absolute bottom-1.5 right-1.5 rounded-full bg-black/60 px-2 py-1 font-noto text-[10px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100"
                >
                  Feature
                </button>
              )}
              <div className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2 py-1 font-noto text-[10px] text-white">
                by {post.displayName}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

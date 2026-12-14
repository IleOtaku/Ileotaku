"use client";

import { useState } from "react";
import { Eye, Images, Lock, Pin, Play } from "lucide-react";
import { formatCount } from "@/lib/formatCount";
import { getPostVideoPoster } from "@/lib/feedMedia";
import { Skeleton } from "@/components/ui";
import type { CreatorPost } from "@/types";
import RatedPostCover, { MaturityTag, usePostVisibility } from "@/components/feed/RatedPostCover";

export interface PostGridCardProps {
  post: CreatorPost;
  onClick: () => void;
  /** Missing Features sprint, Part 10 — shows a small 📌 badge for a pinned post. */
  pinned?: boolean;
}

/** Small square preview cell for a creator's Posts tab — beta feedback: "should just be small
 * cards and not the entire post... like tiktok's" / "3 column grid... like Instagram/TikTok
 * profile grid." Shows the post's own thumbnail (video poster, first image, or a gradient-and-text
 * preview for a text-only post) plus a view count; tapping opens the full post in
 * CreatorPostsViewer.
 *
 * Beta feedback bug: "Videos and image preview... aren't showing their previews. Just broken
 * images." Fixes: (1) recomputes the video poster fresh via getVideoThumbnail(videoUrl) instead of
 * trusting the stored videoPosterUrl field, which every post created before getVideoThumbnail's
 * latest fix has saved with a URL that 404s — this self-heals old posts with no backfill needed;
 * (2) a loading skeleton behind the image so a slow Cloudinary fetch doesn't show empty/broken
 * space; (3) an onError fallback — if a thumbnail URL genuinely fails to load (a deleted asset, a
 * transient Cloudinary error), the cell drops back to the same colored text-preview treatment as a
 * text-only post instead of a browser's broken-image icon. */
export default function PostGridCard(props: PostGridCardProps) {
  const visibility = usePostVisibility(props.post);
  if (visibility !== "visible") {
    return (
      <button type="button" onClick={props.onClick} aria-label="Open post" className="relative w-full overflow-hidden">
        <RatedPostCover post={props.post} visibility={visibility} variant="tile" />
      </button>
    );
  }
  return <VisiblePostGridCard {...props} />;
}

function VisiblePostGridCard({ post, onClick, pinned }: PostGridCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  // A paid series part has no public video link, only its cover (docs/paid-episodes.md).
  const paid = post.paidMedia === true && !post.videoUrl;
  const isVideo = post.mediaType === "video" && (!!post.videoUrl || paid);
  const thumbnail = paid ? post.videoCoverUrl : isVideo ? getPostVideoPoster(post) : post.attachments?.[0];
  const showFallback = !thumbnail || imgFailed;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={post.content ? `Open post: ${post.content.slice(0, 60)}` : "Open post"}
      className="group relative aspect-[3/4] w-full overflow-hidden bg-bg3"
    >
      {showFallback ? (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-clay/40 to-bg3 p-3">
          <p className="line-clamp-4 text-center font-noto text-xs text-white/90">
            {post.content.slice(0, 60)}
          </p>
        </div>
      ) : (
        <>
          {!imgLoaded && <Skeleton className="absolute inset-0 h-full w-full rounded-none" />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            loading="lazy"
            src={thumbnail}
            alt=""
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgFailed(true)}
            className={`h-full w-full object-cover transition-transform group-hover:scale-105 ${imgLoaded ? "opacity-100" : "opacity-0"}`}
          />
        </>
      )}

      <MaturityTag post={post} className="absolute left-1.5 top-1.5" />

      {paid && (
        <span className="absolute bottom-8 right-1.5 flex items-center gap-1 rounded-full bg-black/70 px-1.5 py-0.5 font-noto text-[10px] font-semibold text-gold" aria-label="Paid series part">
          <Lock className="h-3 w-3" /> Paid
        </span>
      )}

      {pinned && (
        <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-gold">
          <Pin className="h-3.5 w-3.5 fill-current" />
        </span>
      )}

      {(post.attachments?.length ?? 0) > 1 && !isVideo && (
        <span className="absolute right-1.5 top-1.5 text-white drop-shadow" aria-label="Photo set">
          <Images className="h-4 w-4" />
        </span>
      )}

      <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/70 to-transparent px-2 py-1.5">
        {isVideo ? <Play className="h-3 w-3 fill-white text-white" /> : <Eye className="h-3 w-3 text-white" />}
        <span className="font-noto text-[12px] font-semibold tabular-nums text-white">{formatCount(post.viewCount)}</span>
      </div>
    </button>
  );
}

"use client";

import { useEffect, useState } from "react";
import { ImageOff, Play } from "lucide-react";
import { getOptimizedImageUrl, getVideoThumbnail } from "@/lib/cloudinary";

/** Covers old broken thumbnail URLs without displaying the browser's torn-image glyph.
 * Only public media comes here; private/view-once files are excluded by getConversationMedia. */
export default function SharedMediaThumbnail({
  url,
  isVideo = false,
  className = "h-full w-full object-cover",
}: {
  url?: string;
  isVideo?: boolean;
  className?: string;
}) {
  const safeUrl = (url ?? "").replace(/^http:\/\/res\.cloudinary\.com\//i, "https://res.cloudinary.com/");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => setAttempt(0), [safeUrl, isVideo]);
  const poster = isVideo ? getVideoThumbnail(safeUrl) : safeUrl;
  const optimized = !isVideo && safeUrl.includes("res.cloudinary.com")
    ? getOptimizedImageUrl(safeUrl, 480, 90)
    : poster;
  const source = attempt === 0 ? poster : optimized;
  const showFallback = !source || attempt >= (optimized !== poster ? 2 : 1);

  if (showFallback) return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-bg3 px-1 text-center text-muted" role="img" aria-label={isVideo ? "Video preview unavailable" : "Image unavailable"}>
      {isVideo ? <Play className="h-5 w-5 text-gold/70" /> : <ImageOff className="h-5 w-5" />}
      <span className="font-noto text-[9px] leading-tight">Preview unavailable</span>
    </div>
  );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img loading="lazy" src={source} alt={isVideo ? "Video preview" : "Shared photo"}
      className={className} onError={() => setAttempt(attempt + 1)} />
  );
}

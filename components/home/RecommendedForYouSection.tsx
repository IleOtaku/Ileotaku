"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { proxyImg } from "@/lib/manga-api";
import { getRecommendations } from "@/lib/recommendations";
import type { PublishedSeries } from "@/types";

/** Missing Features sprint, Part 6 — home feed's "Recommended for You 📖" row, genre-matched to
 * the signed-in reader's own history (lib/recommendations.ts). Same skeleton/empty/row shape as
 * LatestFromFollowingSection, this row's nearest sibling. */
export default function RecommendedForYouSection({ uid }: { uid: string }) {
  const [items, setItems] = useState<PublishedSeries[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    getRecommendations(uid, 10)
      .then((res) => !cancelled && setItems(res))
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, [uid]);

  if (items === null) {
    return (
      <div className="flex gap-4 overflow-x-auto pb-2 scrollbar-hide">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-48 w-32 shrink-0 rounded-xl" />
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-dashed border-muted2 px-4 py-6 font-noto text-sm text-muted">
        <Sparkles className="h-5 w-5 shrink-0" />
        <span>Read a few chapters and we&apos;ll start recommending series you might like.</span>
      </div>
    );
  }

  return (
    <div className="flex gap-4 overflow-x-auto pb-2 scrollbar-hide">
      {items.map((work) => (
        <Link
          key={work.id}
          href={work.format?.toLowerCase() === "prose" ? `/story/${work.id}` : `/manga/${encodeURIComponent(work.id)}`}
          className="group w-32 shrink-0"
        >
          <div className="aspect-[3/4] w-32 overflow-hidden rounded-xl border border-bg4 bg-bg2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              loading="lazy"
              src={proxyImg(work.coverImage)}
              alt={work.title}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          </div>
          <p className="mt-2 truncate font-syne text-xs font-semibold text-text">{work.title}</p>
          <p className="truncate font-noto text-[11px] text-muted">{work.authorName}</p>
        </Link>
      ))}
    </div>
  );
}

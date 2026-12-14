"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ListVideo, Play } from "lucide-react";
import { getContinueWatching } from "@/lib/seriesClient";
import { seriesPlayerHref, type ContinueSeriesItem } from "@/lib/shortSeries";

/**
 * "Continue watching" for AI Shorts series: the series the viewer started, most recent first,
 * each opening the binge player at the next part. Resume is server-side, so it follows the
 * viewer across devices.
 *
 * `variant="sidebar"` is the desktop list; `variant="chip"` is the single pill shown under the
 * mobile tab row.
 */
export default function ContinueWatching({ uid, variant }: { uid: string | undefined; variant: "sidebar" | "chip" }) {
  const [state, setState] = useState<{ uid: string; items: ContinueSeriesItem[] } | null>(null);

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    getContinueWatching()
      .then((items) => { if (!cancelled) setState({ uid, items }); })
      .catch(() => { if (!cancelled) setState({ uid, items: [] }); });
    return () => { cancelled = true; };
  }, [uid]);

  // Ignore a list fetched for a previous account.
  const items = uid && state?.uid === uid ? state.items : [];
  if (!items.length) return null;

  if (variant === "chip") {
    const first = items[0];
    return (
      <Link
        href={seriesPlayerHref(first.seriesId, first.nextPart)}
        className="flex max-w-[86vw] items-center gap-2 rounded-full border border-gold/30 bg-black/75 py-1 pl-1 pr-3 font-noto text-[11px] text-white shadow-xl backdrop-blur-lg"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gold text-black">
          <Play className="h-3 w-3 fill-current" />
        </span>
        <span className="truncate">
          Continue <span className="font-semibold">{first.title}</span> · Part {first.nextPart}
        </span>
        {first.newParts > 0 && (
          <span className="shrink-0 rounded-full bg-clay px-1.5 py-0.5 text-[9px] font-bold uppercase text-ivory">{first.newParts} new</span>
        )}
      </Link>
    );
  }

  return (
    <div>
      <p className="mb-3 flex items-center gap-1.5 pl-1 font-syne text-[10px] font-bold uppercase tracking-[0.22em] text-gold/75">
        <ListVideo className="h-3 w-3" /> Continue watching
      </p>
      <div className="flex flex-col gap-1.5">
        {items.slice(0, 5).map((item) => (
          <Link
            key={item.seriesId}
            href={seriesPlayerHref(item.seriesId, item.nextPart)}
            className="group flex items-center gap-2.5 rounded-xl p-1.5 transition-colors hover:bg-white/5"
          >
            <span className="relative h-12 w-9 shrink-0 overflow-hidden rounded-md bg-white/10">
              {item.coverUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.coverUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
              )}
              <span className="absolute inset-x-0 bottom-0 h-0.5 bg-white/20">
                <span className="block h-full bg-gold" style={{ width: `${Math.min(100, ((item.nextPart - 1) / Math.max(1, item.partCount)) * 100)}%` }} />
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-noto text-xs font-semibold text-ivory group-hover:text-white">{item.title}</span>
              <span className="block truncate font-noto text-[11px] text-white/50">
                Part {item.nextPart} of {item.partCount} · {item.ownerName}
              </span>
            </span>
            {item.newParts > 0 && (
              <span className="shrink-0 rounded-full bg-clay px-1.5 py-0.5 font-noto text-[9px] font-bold uppercase text-ivory">{item.newParts} new</span>
            )}
          </Link>
        ))}
      </div>
    </div>
  );
}

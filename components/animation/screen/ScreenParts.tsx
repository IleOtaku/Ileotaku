"use client";
/* eslint-disable @next/next/no-img-element -- artwork and stills come from Cloudinary/Commons already sized by URL transforms; re-optimising them through next/image would double the image bill. */
import { MATURITY_LABEL, animationMaturity } from "@/lib/contentRatings";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { BookmarkCheck, BookmarkPlus, ChevronLeft, ChevronRight, Play } from "lucide-react";
import { sourceLabel, type AnimationSeries } from "@/lib/animationCatalog";
import { fallbackHue } from "./useScreenCatalog";

export const seriesHref = (id: string) => `/animation/${encodeURIComponent(id)}`;
export const watchHref = (seriesId: string, episodeId: string) =>
  `/animation/${encodeURIComponent(seriesId)}/watch/${encodeURIComponent(episodeId)}`;

/** Artwork with a designed fallback, so a series without art still looks intentional. */
export function SeriesArt({ series, wide = false, className = "", eager = false }: { series: AnimationSeries; wide?: boolean; className?: string; eager?: boolean }) {
  const src = wide ? series.bannerUrl || series.posterUrl : series.posterUrl || series.bannerUrl;
  const [broken, setBroken] = useState(false);
  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        loading={eager ? "eager" : "lazy"}
        onError={() => setBroken(true)}
        className={`h-full w-full object-cover ${className}`}
      />
    );
  }
  const hue = fallbackHue(series.id);
  return (
    <div
      className={`relative flex h-full w-full items-end overflow-hidden p-3 ${className}`}
      style={{ background: `radial-gradient(120% 80% at 20% 10%, hsl(${hue} 55% 38%), transparent 60%), linear-gradient(160deg, hsl(${(hue + 40) % 360} 45% 18%), #0b0a09 75%)` }}
    >
      <span aria-hidden className="absolute -right-4 -top-6 font-cinzel text-[9rem] leading-none text-white/[0.06]">Í</span>
      <span className="relative line-clamp-3 font-cinzel text-lg font-bold leading-tight text-white drop-shadow">{series.title}</span>
    </div>
  );
}

export function RatingBadge({ series }: { series?: { maturity?: unknown; contentRating?: unknown } | null }) {
  const label = MATURITY_LABEL[animationMaturity(series)];
  return <span className="rounded border border-white/30 px-1.5 py-px font-noto text-[10px] font-semibold uppercase tracking-wide text-white/80">{label}</span>;
}

export function metaLine(series: AnimationSeries): string[] {
  const out: string[] = [];
  if (series.episodeCount) out.push(series.episodeCount === 1 ? "Film" : `${series.episodeCount} episodes`);
  out.push(sourceLabel(series));
  if (series.genres?.length) out.push(series.genres.slice(0, 2).join(", "));
  return out;
}

/** Portrait poster card with a hover panel (synopsis, quick play, My List) like a streaming app. */
export function PosterCard({ series, inList, onToggleList, progressPct }: {
  series: AnimationSeries;
  inList?: boolean;
  onToggleList?: (s: AnimationSeries) => void;
  progressPct?: number;
}) {
  return (
    <div className="group/card relative w-[42vw] shrink-0 snap-start sm:w-44 lg:w-48" data-testid="poster-card">
      <Link href={seriesHref(series.id)} className="block">
        <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-bg3 ring-1 ring-white/5 transition duration-300 group-hover/card:ring-gold/60">
          <SeriesArt series={series} className="transition duration-500 group-hover/card:scale-105" />
          {series.source === "creator" && (
            <span className="absolute left-2 top-2 rounded bg-gold px-1.5 py-0.5 font-syne text-[9px] font-extrabold tracking-wider text-bg">ORIGINAL</span>
          )}
          {typeof progressPct === "number" && progressPct > 0 && (
            <span className="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span className="block h-full bg-gold" style={{ width: `${progressPct}%` }} /></span>
          )}
          <div className="absolute inset-0 hidden flex-col justify-end bg-gradient-to-t from-black via-black/85 to-black/30 p-3 opacity-0 transition duration-300 group-hover/card:opacity-100 md:flex">
            <p className="font-syne text-sm font-bold leading-tight text-white">{series.title}</p>
            <p className="mt-1 font-noto text-[11px] text-white/60">{metaLine(series).join(" · ")}</p>
            <p className="mt-2 line-clamp-4 font-noto text-[11px] leading-snug text-white/80">{series.synopsis}</p>
            <span className="mt-3 inline-flex items-center gap-1 font-syne text-xs font-bold text-gold"><Play className="h-3.5 w-3.5 fill-current" /> Watch</span>
          </div>
        </div>
        <p className="mt-2 line-clamp-1 font-syne text-sm font-semibold text-text group-hover/card:text-gold">{series.title}</p>
        <p className="line-clamp-1 font-noto text-xs text-muted">{sourceLabel(series)}</p>
      </Link>
      {onToggleList && (
        <button
          type="button"
          aria-label={inList ? `Remove ${series.title} from My List` : `Add ${series.title} to My List`}
          onClick={() => onToggleList(series)}
          className={`absolute right-2 top-2 rounded-full bg-black/60 p-1.5 backdrop-blur transition md:opacity-0 md:group-hover/card:opacity-100 ${inList ? "text-gold md:opacity-100" : "text-white"}`}
        >
          {inList ? <BookmarkCheck className="h-4 w-4" /> : <BookmarkPlus className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}

/** A horizontal rail with snap scrolling and desktop arrows. */
export function Rail({ title, subtitle, href, children, testId }: { title: string; subtitle?: string; href?: string; children: ReactNode; testId?: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setEdges({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => { el.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [children]);
  const page = (dir: 1 | -1) => scroller.current?.scrollBy({ left: dir * scroller.current.clientWidth * 0.85, behavior: "smooth" });
  return (
    <section className="group/rail relative mt-8 sm:mt-10" data-testid={testId}>
      <div className="mb-3 flex items-end justify-between gap-4 px-4 sm:px-8">
        <div>
          <h2 className="font-syne text-lg font-bold text-white sm:text-xl">{title}</h2>
          {subtitle && <p className="font-noto text-xs text-muted">{subtitle}</p>}
        </div>
        {href && <Link href={href} className="shrink-0 font-syne text-xs font-bold uppercase tracking-wider text-gold hover:text-gold2">View all</Link>}
      </div>
      <div className="relative">
        <div ref={scroller} className="scrollbar-hide flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-4 pb-2 sm:gap-4 sm:px-8" style={{ scrollPaddingInline: "1rem" }}>
          {children}
        </div>
        {!edges.start && (
          <button type="button" aria-label="Scroll left" onClick={() => page(-1)}
            className="absolute inset-y-0 left-0 hidden w-12 items-center justify-center bg-gradient-to-r from-[#0b0a09] to-transparent text-white opacity-0 transition group-hover/rail:opacity-100 md:flex">
            <ChevronLeft className="h-8 w-8" />
          </button>
        )}
        {!edges.end && (
          <button type="button" aria-label="Scroll right" onClick={() => page(1)}
            className="absolute inset-y-0 right-0 hidden w-12 items-center justify-center bg-gradient-to-l from-[#0b0a09] to-transparent text-white opacity-0 transition group-hover/rail:opacity-100 md:flex">
            <ChevronRight className="h-8 w-8" />
          </button>
        )}
      </div>
    </section>
  );
}

export function ScreenSkeleton() {
  return (
    <div className="animate-pulse">
      <div className="h-[62vh] min-h-[420px] w-full bg-white/[0.04]" />
      {[0, 1].map((r) => (
        <div key={r} className="mt-10 px-4 sm:px-8">
          <div className="mb-3 h-5 w-48 rounded bg-white/[0.06]" />
          <div className="flex gap-4 overflow-hidden">
            {Array.from({ length: 7 }).map((_, i) => <div key={i} className="aspect-[2/3] w-[42vw] shrink-0 rounded-lg bg-white/[0.05] sm:w-44 lg:w-48" />)}
          </div>
        </div>
      ))}
    </div>
  );
}

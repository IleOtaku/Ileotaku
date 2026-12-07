"use client";
/* eslint-disable @next/next/no-img-element -- artwork and stills come from Cloudinary/Commons already sized by URL transforms; re-optimising them through next/image would double the image bill. */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { BookmarkCheck, BookmarkPlus, Info, Play, Sparkles } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useUiText } from "@/lib/uiCopy";
import { sourceLabel, episodeThumbnail, type AnimationSeries } from "@/lib/animationCatalog";
import { setInMyList, useScreenLibrary, type SeriesProgress } from "@/lib/animationProgress";
import { PosterCard, Rail, RatingBadge, ScreenSkeleton, SeriesArt, metaLine, seriesHref, watchHref } from "./screen/ScreenParts";
import { episodeLabel, isPlayable, minutes, popularity, useScreenCatalog, useSeriesEpisodes } from "./screen/useScreenCatalog";

/** ÍléOtaku Screen home: a featured hero, then rails — like a streaming service's front page. */
export default function AnimationLibraryClient() {
  const ui = useUiText();
  const { user, loading: authLoading } = useAuth();
  const { series, loading, error } = useScreenCatalog();
  const library = useScreenLibrary(authLoading ? undefined : user?.uid ?? null);
  const byId = useMemo(() => new Map(series.map((s) => [s.id, s])), [series]);

  const toggleList = (s: AnimationSeries) => {
    const inList = !!library.list[s.id];
    setInMyList(user?.uid ?? null, s.id, !inList)
      .then(() => toast.success(inList ? "Removed from My List" : "Added to My List"))
      .catch(() => toast.error("Couldn't update My List. Try again."));
  };

  const rails = useMemo(() => {
    const popular = [...series].sort((a, b) => popularity(b) - popularity(a));
    const newest = [...series].sort((a, b) => (Date.parse(b.latestEpisodeAt || b.createdAt) || 0) - (Date.parse(a.latestEpisodeAt || a.createdAt) || 0));
    const genreCounts = new Map<string, AnimationSeries[]>();
    for (const s of popular) for (const g of s.genres ?? []) genreCounts.set(g, [...(genreCounts.get(g) ?? []), s]);
    const genres = [...genreCounts.entries()].filter(([, list]) => list.length >= 3).sort((a, b) => b[1].length - a[1].length).slice(0, 4);
    return {
      featured: popular.filter((s) => s.bannerUrl || s.posterUrl).slice(0, 6),
      originals: popular.filter((s) => s.source === "creator"),
      popular: popular.slice(0, 20),
      newest: newest.slice(0, 20),
      open: popular.filter((s) => s.source === "open_license"),
      anime: popular.filter((s) => s.source === "official_external" && s.kind === "anime"),
      donghua: popular.filter((s) => s.source === "official_external" && s.kind === "donghua"),
      african: popular.filter((s) => s.source === "official_external" && s.kind === "african"),
      official: popular.filter((s) => s.source === "official_external" && !s.kind),
      genres,
    };
  }, [series]);

  const continueWatching = useMemo(
    () => Object.values(library.progress).filter((p) => byId.has(p.seriesId)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12),
    [library.progress, byId],
  );
  const myList = useMemo(
    () => Object.entries(library.list).sort((a, b) => b[1] - a[1]).map(([id]) => byId.get(id)).filter((s): s is AnimationSeries => !!s),
    [library.list, byId],
  );
  const pctFor = (id: string) => {
    const p = library.progress[id];
    return p && p.duration ? Math.round((p.position / p.duration) * 100) : undefined;
  };
  const card = (s: AnimationSeries) => (
    <PosterCard key={s.id} series={s} inList={!!library.list[s.id]} onToggleList={toggleList} progressPct={pctFor(s.id)} />
  );

  if (loading) return <ScreenSkeleton />;

  return (
    <div data-testid="screen-home">
      {rails.featured.length > 0 ? (
        <Hero items={rails.featured} list={library.list} progress={library.progress} onToggleList={toggleList} />
      ) : (
        <div className="px-4 pb-4 pt-24 sm:px-8">
          <h1 className="font-cinzel text-3xl text-white sm:text-4xl">{ui("Animation Library")}</h1>
        </div>
      )}

      {error && <p role="alert" className="mx-4 mt-6 rounded-xl border border-clay p-4 font-noto text-sm text-clay2 sm:mx-8">{error}</p>}
      {!error && series.length === 0 && (
        <div className="mx-4 mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-8 font-noto text-sm text-muted sm:mx-8">
          No approved animations yet. Creator series and open films appear here once they pass review.
        </div>
      )}

      <div className={rails.featured.length ? "relative z-10 -mt-16 sm:-mt-24" : ""}>
        {continueWatching.length > 0 && (
          <Rail title="Continue Watching" testId="rail-continue">
            {continueWatching.map((p) => <ContinueCard key={p.seriesId} progress={p} series={byId.get(p.seriesId)!} />)}
          </Rail>
        )}
        {myList.length > 0 && <Rail title="My List" href="/animation/my-list" testId="rail-list">{myList.slice(0, 20).map(card)}</Rail>}
        {rails.originals.length > 0 && (
          <Rail title="ÍléOtaku Originals" subtitle="Animation made by independent creators, published here first" testId="rail-originals">
            {rails.originals.map(card)}
          </Rail>
        )}
        {rails.popular.length > 0 && <Rail title="Popular on Screen" href="/animation/browse?sort=popular" testId="rail-popular">{rails.popular.map(card)}</Rail>}
        {rails.newest.length > 0 && <Rail title="Newly added" href="/animation/browse?sort=new">{rails.newest.map(card)}</Rail>}
        {rails.genres.map(([genre, list]) => (
          <Rail key={genre} title={genre} href={`/animation/browse?genre=${encodeURIComponent(genre)}`}>{list.slice(0, 20).map(card)}</Rail>
        ))}
        {rails.open.length > 0 && (
          <Rail title="Open films" subtitle="Creative Commons animation, credited to its makers">{rails.open.map(card)}</Rail>
        )}
        {rails.anime.length > 0 && (
          <Rail title="Free anime" subtitle="Full episodes from the studios' official channels" href="/animation/browse?type=anime" testId="rail-anime">{rails.anime.map(card)}</Rail>
        )}
        {rails.donghua.length > 0 && (
          <Rail title="Donghua" subtitle="Chinese animation, free from the official studios" href="/animation/browse?type=donghua" testId="rail-donghua">{rails.donghua.map(card)}</Rail>
        )}
        {rails.african.length > 0 && (
          <Rail title="Made in Africa" subtitle="African animation for kids and families" href="/animation/browse?type=african" testId="rail-african">{rails.african.map(card)}</Rail>
        )}
        {rails.official.length > 0 && (
          <Rail title="Official free anime" subtitle="Streams on the rightsholder's own channel — availability varies by region">{rails.official.map(card)}</Rail>
        )}

        <section className="mx-4 mt-12 overflow-hidden rounded-2xl bg-gradient-to-r from-clay/25 via-gold/10 to-transparent p-6 ring-1 ring-gold/20 sm:mx-8 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex items-center gap-2 font-syne text-xs font-bold uppercase tracking-[.2em] text-gold"><Sparkles className="h-4 w-4" /> For animators</p>
              <h2 className="mt-1 font-cinzel text-2xl text-white">{ui("Publish your animation")}</h2>
              <p className="mt-1 max-w-xl font-noto text-sm text-white/70">Put your series in front of ÍléOtaku viewers. Platinum members&apos; watch time pays animators every month.</p>
            </div>
            <Link href="/creator" className="shrink-0 rounded-full bg-gold px-6 py-2.5 text-center font-syne text-sm font-bold text-bg hover:bg-gold2">Open Animation Studio</Link>
          </div>
        </section>
      </div>
    </div>
  );
}

function Hero({ items, list, progress, onToggleList }: {
  items: AnimationSeries[];
  list: Record<string, number>;
  progress: Record<string, SeriesProgress>;
  onToggleList: (s: AnimationSeries) => void;
}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const touch = useRef<number | null>(null);
  const active = items[index % items.length];
  const { episodes } = useSeriesEpisodes(active?.id ?? null);

  useEffect(() => {
    if (paused || items.length < 2) return;
    const id = setTimeout(() => setIndex((i) => (i + 1) % items.length), 9000);
    return () => clearTimeout(id);
  }, [index, paused, items.length]);

  if (!active) return null;
  const p = progress[active.id];
  const resume = p ? episodes.find((e) => e.id === p.episodeId) : undefined;
  const first = episodes.find((e) => isPlayable(e));
  const target = resume && isPlayable(resume) ? resume : first;
  const external = !target && episodes.find((e) => e.officialUrl);
  const inList = !!list[active.id];

  return (
    <section
      className="relative h-[70vh] min-h-[460px] w-full overflow-hidden sm:h-[78vh] sm:max-h-[760px]"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = null;
        if (start === null) return;
        const dx = e.changedTouches[0].clientX - start;
        if (Math.abs(dx) > 50) setIndex((i) => (i + (dx < 0 ? 1 : items.length - 1)) % items.length);
      }}
      data-testid="screen-hero"
    >
      {items.map((s, i) => (
        <div key={s.id} aria-hidden={i !== index} className={`absolute inset-0 transition-opacity duration-1000 ${i === index ? "opacity-100" : "opacity-0"}`}>
          <SeriesArt series={s} wide eager={i === 0} className={i === index ? "animate-[heroZoom_12s_ease-out_forwards]" : ""} />
        </div>
      ))}
      <div className="absolute inset-0 bg-gradient-to-r from-[#0b0a09] via-[#0b0a09]/70 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#0b0a09] via-transparent to-black/40" />

      <div className="absolute inset-x-0 bottom-24 px-4 sm:bottom-32 sm:px-8">
        <div key={active.id} className="max-w-xl animate-[heroIn_700ms_ease-out]">
          <p className="mb-3 inline-flex items-center gap-2 font-syne text-[11px] font-extrabold uppercase tracking-[.25em] text-gold">
            {sourceLabel(active)}
          </p>
          <h1 className="font-cinzel text-4xl font-bold leading-[1.05] text-white drop-shadow-lg sm:text-6xl">{active.title}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-2 font-noto text-xs text-white/75 sm:text-sm">
            <RatingBadge rating={active.contentRating} />
            {metaLine(active).map((m) => <span key={m} className="before:mr-2 before:content-['•'] first:before:hidden">{m}</span>)}
          </div>
          <p className="mt-3 line-clamp-3 font-noto text-sm leading-relaxed text-white/80 sm:text-base">{active.synopsis}</p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            {target ? (
              <Link href={watchHref(active.id, target.id)} className="inline-flex items-center gap-2 rounded-md bg-gold px-5 py-2.5 font-syne text-sm font-bold uppercase tracking-wide text-bg shadow-lg shadow-gold/20 transition hover:bg-gold2">
                <Play className="h-4 w-4 fill-current" />
                {resume && isPlayable(resume) ? `Continue ${episodeLabel(resume, active.episodeCount === 1)}` : `Start watching ${episodeLabel(target, active.episodeCount === 1)}`}
              </Link>
            ) : external ? (
              <a href={external.officialUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md bg-gold px-5 py-2.5 font-syne text-sm font-bold uppercase tracking-wide text-bg hover:bg-gold2">
                <Play className="h-4 w-4 fill-current" /> Watch official stream ↗
              </a>
            ) : (
              <Link href={seriesHref(active.id)} className="inline-flex items-center gap-2 rounded-md bg-gold px-5 py-2.5 font-syne text-sm font-bold uppercase tracking-wide text-bg hover:bg-gold2">
                <Play className="h-4 w-4 fill-current" /> Watch
              </Link>
            )}
            <button type="button" onClick={() => onToggleList(active)} aria-label={inList ? "Remove from My List" : "Add to My List"}
              className={`inline-flex h-10 w-10 items-center justify-center rounded-md ring-2 transition ${inList ? "text-gold ring-gold" : "text-white ring-white/60 hover:bg-white/10"}`}>
              {inList ? <BookmarkCheck className="h-5 w-5" /> : <BookmarkPlus className="h-5 w-5" />}
            </button>
            <Link href={seriesHref(active.id)} className="inline-flex items-center gap-2 rounded-md px-3 py-2.5 font-syne text-sm font-semibold text-white/85 hover:text-white">
              <Info className="h-4 w-4" /> More info
            </Link>
          </div>
        </div>
      </div>

      {items.length > 1 && (
        <div className="absolute bottom-24 right-4 hidden gap-2 sm:bottom-32 sm:right-8 sm:flex">
          {items.map((s, i) => (
            <button key={s.id} type="button" aria-label={`Show ${s.title}`} onClick={() => setIndex(i)}
              className="relative h-1 w-10 overflow-hidden rounded-full bg-white/25">
              {i === index && <span className={`absolute inset-y-0 left-0 bg-gold ${paused ? "w-full" : "animate-[heroProgress_9s_linear_forwards]"}`} />}
              {i < index && <span className="absolute inset-0 bg-white/60" />}
            </button>
          ))}
        </div>
      )}
      {items.length > 1 && (
        <div className="absolute bottom-20 left-1/2 flex -translate-x-1/2 gap-1.5 sm:hidden">
          {items.map((s, i) => <span key={s.id} className={`h-1.5 rounded-full transition-all ${i === index ? "w-5 bg-gold" : "w-1.5 bg-white/40"}`} />)}
        </div>
      )}
    </section>
  );
}

/** Landscape resume card: the episode's own still, a progress bar and time left. */
function ContinueCard({ progress, series }: { progress: SeriesProgress; series: AnimationSeries }) {
  const { episodes } = useSeriesEpisodes(series.id);
  const index = episodes.findIndex((e) => e.id === progress.episodeId);
  const current = index >= 0 ? episodes[index] : undefined;
  const done = progress.episodes?.[progress.episodeId]?.done;
  const upNext = done ? episodes.slice(index + 1).find((e) => isPlayable(e)) : undefined;
  const ep = upNext ?? current;
  const pct = !upNext && progress.duration ? Math.min(100, (progress.position / progress.duration) * 100) : 0;
  const left = !upNext && progress.duration ? progress.duration - progress.position : 0;
  const href = ep && isPlayable(ep) ? watchHref(series.id, ep.id) : seriesHref(series.id);
  const thumb = ep ? ep.thumbnailUrl || episodeThumbnail({ videoUrl: "", posterUrl: ep.posterUrl }, series.bannerUrl || series.posterUrl) : "";
  return (
    <Link href={href} className="group/cw block w-[72vw] shrink-0 snap-start sm:w-72 lg:w-80" data-testid="continue-card">
      <div className="relative aspect-video overflow-hidden rounded-lg bg-bg3 ring-1 ring-white/5 transition group-hover/cw:ring-gold/60">
        {thumb ? <img src={thumb} alt="" draggable={false} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover/cw:scale-105" /> : <SeriesArt series={series} wide />}
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition group-hover/cw:bg-black/40">
          <span className="flex h-12 w-12 scale-75 items-center justify-center rounded-full bg-gold text-bg opacity-0 transition group-hover/cw:scale-100 group-hover/cw:opacity-100">
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </span>
        </span>
        {upNext && <span className="absolute left-2 top-2 rounded bg-black/75 px-1.5 py-0.5 font-syne text-[10px] font-bold uppercase tracking-wider text-gold">Up next</span>}
        {left > 0 && <span className="absolute bottom-2.5 right-2 rounded bg-black/75 px-1.5 py-0.5 font-noto text-[10px] text-white">{minutes(left)} left</span>}
        <span className="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span className="block h-full bg-gold" style={{ width: `${pct}%` }} /></span>
      </div>
      <p className="mt-2 line-clamp-1 font-syne text-sm font-semibold text-text group-hover/cw:text-gold">{series.title}</p>
      <p className="line-clamp-1 font-noto text-xs text-muted">
        {ep ? `${episodeLabel(ep, series.episodeCount === 1)} · ${ep.title}` : `Episode ${progress.episodeNumber}`}
      </p>
    </Link>
  );
}

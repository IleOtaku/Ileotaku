"use client";
/* eslint-disable @next/next/no-img-element -- artwork and stills come from Cloudinary/Commons already sized by URL transforms; re-optimising them through next/image would double the image bill. */
import { MATURITY_LABEL, animationMaturity } from "@/lib/contentRatings";
import { useMemo, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { ArrowDownUp, BookmarkCheck, BookmarkPlus, Check, ExternalLink, Flag, Lock, Play, Share2 } from "lucide-react";
import { coinsLabel } from "@/lib/paidMedia";
import { useAuth } from "@/hooks/useAuth";
import { sourceLabel, type AnimationEpisode, type AnimationSeries } from "@/lib/animationCatalog";
import { setInMyList, useScreenLibrary } from "@/lib/animationProgress";
import { PosterCard, Rail, RatingBadge, SeriesArt, metaLine, watchHref } from "./screen/ScreenParts";
import { episodeLabel, isLocked, isPlayable, minutes, popularity, useScreenCatalog, useSeries, useSeriesEpisodes } from "./screen/useScreenCatalog";

/** A series' page: banner, synopsis, start/continue, the episode grid, credits and more like it. */
export default function AnimationDetailClient({ id }: { id: string }) {
  const { user, loading: authLoading } = useAuth();
  const { series: catalog } = useScreenCatalog();
  const { series, loading: catalogLoading } = useSeries(id);
  const { episodes, loading: episodesLoading, error } = useSeriesEpisodes(id);
  const library = useScreenLibrary(authLoading ? undefined : user?.uid ?? null);
  const [tab, setTab] = useState<"episodes" | "details">("episodes");
  const [newestFirst, setNewestFirst] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [reporting, setReporting] = useState(false);

  const progress = library.progress[id];
  const inList = !!library.list[id];
  const single = episodes.length === 1;

  const sorted = useMemo(() => (newestFirst ? [...episodes].reverse() : episodes), [episodes, newestFirst]);
  const resumeEp = progress ? episodes.find((e) => e.id === progress.episodeId) : undefined;
  const resumeDone = progress?.episodes?.[progress.episodeId]?.done;
  const nextAfterResume = resumeEp && resumeDone ? episodes.slice(episodes.indexOf(resumeEp) + 1).find((e) => isPlayable(e)) : undefined;
  const firstPlayable = episodes.find((e) => isPlayable(e));
  const primary = nextAfterResume ?? (resumeEp && isPlayable(resumeEp) ? resumeEp : firstPlayable);
  const primaryLabel = nextAfterResume
    ? `Continue: ${episodeLabel(nextAfterResume, single)}`
    : resumeEp && isPlayable(resumeEp) && primary === resumeEp
      ? resumeDone ? `Watch again: ${episodeLabel(resumeEp, single)}` : `Continue ${episodeLabel(resumeEp, single)}`
      : `Start watching ${primary ? episodeLabel(primary, single) : ""}`;
  const external = !primary ? episodes.find((e) => e.officialUrl) : undefined;

  const related = useMemo(() => {
    if (!series) return [];
    const genres = new Set(series.genres ?? []);
    return catalog
      .filter((s) => s.id !== series.id)
      .map((s) => ({ s, score: (s.genres ?? []).filter((g) => genres.has(g)).length * 10 + (s.source === series.source ? 3 : 0) }))
      .sort((a, b) => b.score - a.score || popularity(b.s) - popularity(a.s))
      .slice(0, 16)
      .map((x) => x.s);
  }, [catalog, series]);

  function toggleList(target: AnimationSeries) {
    const has = !!library.list[target.id];
    setInMyList(user?.uid ?? null, target.id, !has)
      .then(() => toast.success(has ? "Removed from My List" : "Added to My List"))
      .catch(() => toast.error("Couldn't update My List. Try again."));
  }
  async function share() {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: series?.title, url });
      else { await navigator.clipboard.writeText(url); toast.success("Link copied"); }
    } catch { /* cancelled */ }
  }
  async function reportCopyright() {
    if (!user) return toast.error("Sign in to report a copyright violation.");
    const description = window.prompt("Identify the copyrighted work and provide a link to the original rights holder or evidence.");
    if (!description) return;
    setReporting(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/animation/report", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ seriesId: id, episodeId: episodes[0]?.id ?? "", reason: description }),
      });
      if (!res.ok) throw new Error("Report couldn't be submitted.");
      toast.success("Copyright report sent for review.");
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setReporting(false); }
  }

  if (catalogLoading) return <div className="h-[70vh] animate-pulse bg-white/[0.03]" />;
  if (!series) {
    return (
      <div className="mx-auto max-w-xl px-6 pb-20 pt-32 text-center">
        <h1 className="font-cinzel text-2xl text-white">This title isn&apos;t available</h1>
        <p className="mt-2 font-noto text-sm text-muted">It may have been removed or is still in review.</p>
        <Link href="/animation" className="mt-6 inline-block rounded-full bg-gold px-5 py-2 font-syne text-sm font-bold text-bg">Back to Screen</Link>
      </div>
    );
  }

  return (
    <div data-testid="series-page">
      {/* Banner */}
      <section className="relative min-h-[520px] w-full overflow-hidden sm:min-h-[560px]">
        <div className="absolute inset-0">
          <SeriesArt series={series} wide eager className="scale-105 opacity-60 blur-[2px] sm:opacity-70 sm:blur-0" />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-[#0b0a09] via-[#0b0a09]/85 to-[#0b0a09]/30" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0b0a09] via-[#0b0a09]/20 to-black/50" />
        <div className="relative mx-auto flex max-w-screen-2xl gap-8 px-4 pb-10 pt-24 sm:px-8 sm:pt-32">
          <div className="hidden w-56 shrink-0 overflow-hidden rounded-xl shadow-2xl ring-1 ring-white/10 md:block lg:w-64">
            <div className="aspect-[2/3]"><SeriesArt series={series} eager /></div>
          </div>
          <div className="min-w-0 max-w-2xl self-end">
            <p className="font-syne text-[11px] font-extrabold uppercase tracking-[.25em] text-gold">{sourceLabel(series)}</p>
            <h1 className="mt-2 font-cinzel text-3xl font-bold leading-tight text-white sm:text-5xl">{series.title}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-2 font-noto text-xs text-white/75 sm:text-sm">
              <RatingBadge series={series} />
              {metaLine(series).map((m) => <span key={m} className="before:mr-2 before:content-['•'] first:before:hidden">{m}</span>)}
              {series.audioLanguage && <span className="before:mr-2 before:content-['•']">{series.audioLanguage}</span>}
            </div>
            <p className="mt-1 font-noto text-xs text-white/55">By {series.creatorName}</p>
            <p className={`mt-4 font-noto text-sm leading-relaxed text-white/85 sm:text-base ${expanded ? "" : "line-clamp-3"}`}>{series.synopsis}</p>
            {series.synopsis.length > 220 && (
              <button type="button" onClick={() => setExpanded(!expanded)} className="mt-1 font-syne text-xs font-bold uppercase tracking-wider text-gold">{expanded ? "Less" : "More details"}</button>
            )}
            <div className="mt-6 flex flex-wrap items-center gap-3">
              {primary ? (
                <Link href={watchHref(series.id, primary.id)} className="inline-flex items-center gap-2 rounded-md bg-gold px-6 py-3 font-syne text-sm font-bold uppercase tracking-wide text-bg shadow-lg shadow-gold/20 hover:bg-gold2" data-testid="series-primary">
                  <Play className="h-4 w-4 fill-current" /> {primaryLabel}
                </Link>
              ) : external ? (
                <a href={external.officialUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md bg-gold px-6 py-3 font-syne text-sm font-bold uppercase tracking-wide text-bg hover:bg-gold2">
                  <ExternalLink className="h-4 w-4" /> {series.source === "official_external" ? "Open official YouTube playlist" : "Watch on the creator's site"}
                </a>
              ) : !episodesLoading ? (
                <span className="rounded-md bg-white/10 px-5 py-3 font-noto text-sm text-white/70">Episodes coming soon</span>
              ) : null}
              <button type="button" onClick={() => toggleList(series)} className={`inline-flex items-center gap-2 rounded-md px-4 py-3 font-syne text-sm font-bold uppercase tracking-wide ring-2 transition ${inList ? "text-gold ring-gold" : "text-white ring-white/50 hover:bg-white/10"}`}>
                {inList ? <BookmarkCheck className="h-4 w-4" /> : <BookmarkPlus className="h-4 w-4" />}{inList ? "In My List" : "My List"}
              </button>
              <button type="button" onClick={() => void share()} aria-label="Share" className="inline-flex h-11 w-11 items-center justify-center rounded-md text-white/80 hover:bg-white/10 hover:text-white">
                <Share2 className="h-5 w-5" />
              </button>
            </div>
            {series.genres && series.genres.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2">
                {series.genres.map((g) => (
                  <Link key={g} href={`/animation/browse?genre=${encodeURIComponent(g)}`} className="rounded-full bg-white/10 px-3 py-1 font-noto text-xs text-white/80 hover:bg-gold hover:text-bg">{g}</Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Tabs */}
      <div className="sticky top-14 z-30 border-b border-white/10 bg-[#0b0a09]/95 backdrop-blur sm:top-16">
        <div className="mx-auto flex max-w-screen-2xl items-center gap-6 px-4 sm:px-8">
          {(["episodes", "details"] as const).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={`relative py-3.5 font-syne text-sm font-bold uppercase tracking-wider ${tab === t ? "text-white" : "text-white/50 hover:text-white/80"}`}>
              {t === "episodes" ? (single ? "Film" : `Episodes${episodes.length ? ` (${episodes.length})` : ""}`) : "Details"}
              {tab === t && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-gold" />}
            </button>
          ))}
          <span className="flex-1" />
          {tab === "episodes" && episodes.length > 1 && (
            <button type="button" onClick={() => setNewestFirst(!newestFirst)} className="flex items-center gap-1.5 font-noto text-xs text-white/70 hover:text-white">
              <ArrowDownUp className="h-4 w-4" /> {newestFirst ? "Newest first" : "Oldest first"}
            </button>
          )}
        </div>
      </div>

      <div className="mx-auto max-w-screen-2xl px-4 py-6 sm:px-8">
        {tab === "episodes" ? (
          episodesLoading ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {[0, 1, 2, 3].map((i) => <div key={i} className="aspect-video animate-pulse rounded-lg bg-white/[0.05]" />)}
            </div>
          ) : error ? (
            <p className="font-noto text-sm text-clay2">{error}</p>
          ) : episodes.length === 0 ? (
            <p className="font-noto text-sm text-muted">No episodes are published yet.</p>
          ) : (
            <div className="grid grid-cols-1 gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="episode-grid">
              {sorted.map((ep) => (
                <EpisodeCard key={ep.id} series={series} ep={ep} single={single} mark={progress?.episodes?.[ep.id]} />
              ))}
            </div>
          )
        ) : (
          <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="space-y-4">
              <h2 className="font-syne text-lg font-bold text-white">About</h2>
              <p className="whitespace-pre-line font-noto text-sm leading-relaxed text-white/80">{series.synopsis}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 font-noto text-sm">
                <dt className="text-muted">Creator</dt><dd className="text-white">{series.creatorName}</dd>
                <dt className="text-muted">Type</dt><dd className="text-white">{sourceLabel(series)}</dd>
                {series.audioLanguage && <><dt className="text-muted">Audio</dt><dd className="text-white">{series.audioLanguage}</dd></>}
                <dt className="text-muted">Rating</dt><dd className="text-white">{MATURITY_LABEL[animationMaturity(series)]}</dd>
                {series.genres?.length ? <><dt className="text-muted">Genres</dt><dd className="text-white">{series.genres.join(", ")}</dd></> : null}
              </dl>
            </div>
            <aside className="space-y-3 rounded-2xl bg-white/[0.03] p-5 ring-1 ring-white/10">
              <h3 className="font-syne text-sm font-bold text-white">Rights &amp; credits</h3>
              <p className="font-noto text-xs text-white/70">{series.attribution || "Original creator-owned animation"}</p>
              <p className="font-noto text-xs text-white/70">Rights: {series.source === "official_external" ? "Official stream on the rightsholder's channel" : series.rightsBasis}{series.license ? ` · ${series.license}` : ""}</p>
              {series.licenseUrl && <a href={series.licenseUrl} className="block font-noto text-xs text-gold underline" target="_blank" rel="noopener noreferrer">View licence terms</a>}
              {series.rightsEvidenceUrl && <a href={series.rightsEvidenceUrl} className="block font-noto text-xs text-gold underline" target="_blank" rel="noopener noreferrer">Original source / permission</a>}
              <button type="button" onClick={() => void reportCopyright()} disabled={reporting} className="mt-2 inline-flex items-center gap-2 font-noto text-xs text-clay2 hover:underline">
                <Flag className="h-3.5 w-3.5" /> {reporting ? "Submitting…" : "Report copyright infringement"}
              </button>
            </aside>
          </div>
        )}
      </div>

      {related.length > 0 && (
        <Rail title="More like this">
          {related.map((s) => <PosterCard key={s.id} series={s} inList={!!library.list[s.id]} onToggleList={toggleList} />)}
        </Rail>
      )}
    </div>
  );
}

function EpisodeCard({ series, ep, single, mark }: {
  series: AnimationSeries;
  ep: AnimationEpisode;
  single: boolean;
  mark?: { p: number; d: number; done?: boolean };
}) {
  const pct = mark?.done ? 100 : mark && mark.d ? Math.min(100, (mark.p / mark.d) * 100) : 0;
  const thumb = ep.thumbnailUrl || series.bannerUrl || series.posterUrl;
  const body = (
    <>
      <div className="relative aspect-video overflow-hidden rounded-lg bg-bg3 ring-1 ring-white/5 transition group-hover/ep:ring-gold/60">
        {thumb ? <img src={thumb} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover transition duration-500 group-hover/ep:scale-105" /> : <SeriesArt series={series} wide />}
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition group-hover/ep:bg-black/45">
          <span className="flex h-12 w-12 scale-75 items-center justify-center rounded-full bg-gold text-bg opacity-0 transition group-hover/ep:scale-100 group-hover/ep:opacity-100">
            {isPlayable(ep) ? <Play className="ml-0.5 h-5 w-5 fill-current" /> : <ExternalLink className="h-5 w-5" />}
          </span>
        </span>
        {ep.durationSeconds > 0 && <span className="absolute bottom-2.5 right-2 rounded bg-black/75 px-1.5 py-0.5 font-noto text-[10px] text-white">{minutes(ep.durationSeconds)}</span>}
        {!isPlayable(ep) && <span className="absolute left-2 top-2 rounded bg-black/75 px-1.5 py-0.5 font-noto text-[10px] text-white">{series.source === "official_external" ? "YouTube ↗" : "Official site ↗"}</span>}
        {isLocked(ep) && <span className="absolute right-2 top-2 flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.5 font-noto text-[10px] font-semibold text-gold" data-testid="episode-price"><Lock className="h-3 w-3" /> {coinsLabel(ep.price ?? 0)}</span>}
        {!isLocked(ep) && ep.access === "unlocked" && <span className="absolute right-2 top-2 rounded bg-black/75 px-1.5 py-0.5 font-noto text-[10px] text-white/80">Unlocked</span>}
        {mark?.done && <span className="absolute left-2 top-2 flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.5 font-noto text-[10px] text-gold"><Check className="h-3 w-3" /> Watched</span>}
        {pct > 0 && <span className="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span className="block h-full bg-gold" style={{ width: `${pct}%` }} /></span>}
      </div>
      <p className="mt-2.5 font-noto text-[11px] font-semibold uppercase tracking-wider text-white/50">{series.title}</p>
      <p className="line-clamp-2 font-syne text-sm font-semibold text-white group-hover/ep:text-gold">
        {ep.externalPlaylist || single ? ep.title : `${episodeLabel(ep)} - ${ep.title}`}
      </p>
      {ep.synopsis && <p className="mt-1 line-clamp-2 font-noto text-xs text-muted">{ep.synopsis}</p>}
    </>
  );
  if (isPlayable(ep)) return <Link href={watchHref(series.id, ep.id)} className="group/ep block" data-testid="episode-card">{body}</Link>;
  if (ep.officialUrl) return <a href={ep.officialUrl} target="_blank" rel="noopener noreferrer" className="group/ep block" data-testid="episode-card">{body}</a>;
  return <div className="group/ep block opacity-60">{body}</div>;
}

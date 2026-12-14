"use client";
/* eslint-disable @next/next/no-img-element -- artwork and stills come from Cloudinary/Commons already sized by URL transforms; re-optimising them through next/image would double the image bill. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { ArrowLeft, BookmarkCheck, BookmarkPlus, Check, ExternalLink, Flag, Lock, Play, Share2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { isYouTubeId, type AnimationEpisode } from "@/lib/animationCatalog";
import { saveEpisodeProgress, setInMyList, useScreenLibrary } from "@/lib/animationProgress";
import CinematicPlayer from "./CinematicPlayer";
import YouTubeEpisodePlayer from "./YouTubeEpisodePlayer";
import { RatingBadge, SeriesArt, seriesHref, watchHref } from "./screen/ScreenParts";
import { episodeLabel, isLocked, isPlayable, minutes, useSeries, useSeriesEpisodes } from "./screen/useScreenCatalog";
import { useEpisodePlayback } from "./screen/useEpisodePlayback";
import UnlockPanel from "@/components/paid/UnlockPanel";
import { coinsLabel } from "@/lib/paidMedia";

const playable = (e: AnimationEpisode) => isPlayable(e);

/** The watch page: theatre player on black, then the episode's details and what's next. */
export default function AnimationWatchClient({ id, episodeId }: { id: string; episodeId: string }) {
  const router = useRouter();
  const { user, profile, loading: authLoading } = useAuth();
  const { series, loading: seriesLoading } = useSeries(id);
  const { episodes, loading: episodesLoading, reload: reloadEpisodes } = useSeriesEpisodes(id);
  const library = useScreenLibrary(authLoading ? undefined : user?.uid ?? null);
  const [libraryTimedOut, setLibraryTimedOut] = useState(false);
  const [reporting, setReporting] = useState(false);
  const activeWatch = useRef("");
  const finishedWatch = useRef(new Set<string>());
  const lastSaved = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setLibraryTimedOut(true), 2500);
    return () => clearTimeout(t);
  }, []);

  // Keyboard "save page" does nothing useful on a stream; don't offer it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const index = episodes.findIndex((e) => e.id === episodeId);
  const episode: AnimationEpisode | undefined = index >= 0 ? episodes[index] : undefined;
  const next = index >= 0 ? episodes.slice(index + 1).find(playable) : undefined;
  const single = episodes.length === 1;
  const mark = library.progress[id]?.episodes?.[episodeId];
  const startAt = mark && !mark.done ? mark.p : 0;
  const ready = !!episode && (library.ready || libraryTimedOut);
  const play = useEpisodePlayback(id, episode);
  const playback = play.status === "ready" ? play.playback : null;
  const lastRefresh = useRef(0);
  // A paid episode plays from a signed link that expires; when it stops loading, ask for a new one
  // (at most once a minute, so a broken file can't loop) and carry on from the saved position.
  const refreshLink = useCallback(() => {
    if (!episode?.protected || Date.now() - lastRefresh.current < 60_000) return false;
    lastRefresh.current = Date.now();
    play.refresh();
    return true;
  }, [episode?.protected, play]);

  useEffect(() => { lastSaved.current = 0; }, [episodeId]);

  const save = useCallback((position: number, duration: number) => {
    if (!episode || !duration) return;
    lastSaved.current = position;
    void saveEpisodeProgress(user?.uid ?? null, {
      seriesId: id, episodeId: episode.id, episodeNumber: episode.episodeNumber,
      position, duration, creditsStart: episode.creditsStart,
    }).catch(() => {});
  }, [episode, id, user]);

  const recordWatch = useCallback(async (action: "start" | "complete", epId: string) => {
    if (!user) return;
    try {
      const token = await user.getIdToken();
      await fetch("/api/animation/watch", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ seriesId: id, episodeId: epId, action }),
      });
    } catch {
      // Watch analytics must not interrupt playback.
    }
  }, [id, user]);

  function onStartWatch(epId: string) {
    if (activeWatch.current === epId) return;
    activeWatch.current = epId;
    void recordWatch("start", epId);
  }
  function onProgressWatch(epId: string, seconds: number) {
    if (series?.source !== "creator" || seconds < 30 || finishedWatch.current.has(epId)) return;
    finishedWatch.current.add(epId);
    void recordWatch("complete", epId);
  }

  const goNext = useCallback(() => {
    if (next) router.replace(watchHref(id, next.id));
  }, [next, id, router]);

  const nextInfo = useMemo(() => next ? {
    label: single ? "Watch next" : `${episodeLabel(next)}`,
    title: next.title,
    thumbnail: next.thumbnailUrl,
    go: goNext,
  } : null, [next, single, goNext]);

  const watermark = user ? `${profile?.handle ? "@" + profile.handle : profile?.displayName || "Viewer"} · ${user.uid.slice(0, 6)}` : null;
  const inList = !!library.list[id];

  async function share() {
    try {
      const url = window.location.origin + seriesHref(id);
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
        body: JSON.stringify({ seriesId: id, episodeId, reason: description }),
      });
      if (!res.ok) throw new Error("Report couldn't be submitted.");
      toast.success("Copyright report sent for review.");
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setReporting(false); }
  }

  if (!seriesLoading && !episodesLoading && (!series || !episode)) {
    return (
      <div className="mx-auto max-w-xl px-6 pb-20 pt-32 text-center text-white">
        <h1 className="font-cinzel text-2xl">This episode isn&apos;t available</h1>
        <p className="mt-2 font-noto text-sm text-white/60">It may have been removed or is still in review.</p>
        <Link href={series ? seriesHref(id) : "/animation"} className="mt-6 inline-block rounded-full bg-gold px-5 py-2 font-syne text-sm font-bold text-bg">
          {series ? "Back to the series" : "Back to Screen"}
        </Link>
      </div>
    );
  }

  const title = series?.title ?? "";
  const label = episode ? (single || episode.externalPlaylist ? episode.title : `${episodeLabel(episode)} - ${episode.title}`) : "";

  return (
    <div className="min-h-screen bg-black text-white" data-testid="watch-page">
      <div className="mx-auto w-full" style={{ maxWidth: "min(100vw, calc(86vh * 16 / 9))" }}>
        {ready && episode && play.status === "locked" ? (
          <div className="relative flex aspect-video flex-col items-center justify-center gap-4 overflow-hidden p-6 text-center" data-testid="watch-locked">
            {series && <div className="absolute inset-0 opacity-30"><SeriesArt series={series} wide /></div>}
            <div className="absolute inset-0 bg-black/60" />
            <div className="relative">
              <UnlockPanel
                price={play.price}
                what="episode"
                endpoint="/api/animation/unlock"
                body={{ seriesId: id, episodeId: episode.id }}
                tone="overlay"
                onUnlocked={reloadEpisodes}
              />
            </div>
          </div>
        ) : ready && episode && playback ? (
          <CinematicPlayer
            key={`${episode.id}:${playback.file ?? ""}`}
            playback={playback}
            poster={episode.thumbnailUrl || series?.bannerUrl || series?.posterUrl || undefined}
            title={title}
            subtitle={label}
            startAt={lastSaved.current > 0 ? lastSaved.current : startAt}
            intro={typeof episode.introStart === "number" && typeof episode.introEnd === "number" ? { start: episode.introStart, end: episode.introEnd } : null}
            creditsStart={episode.creditsStart}
            subtitles={episode.subtitles}
            next={nextInfo}
            watermark={watermark}
            autoPlay
            onBack={() => router.push(seriesHref(id))}
            onPlay={() => onStartWatch(episode.id)}
            onTimeUpdate={(seconds, duration) => {
              onProgressWatch(episode.id, seconds);
              if (Math.abs(seconds - lastSaved.current) >= 10) save(seconds, duration);
            }}
            onCheckpoint={save}
            onSourceError={refreshLink}
          />
        ) : ready && episode && play.status === "error" && episode.protected ? (
          <div className="flex aspect-video flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="font-noto text-sm text-white/80">{play.message || "This episode can't play right now."}</p>
            <button type="button" onClick={play.refresh} className="rounded-md bg-gold px-5 py-2 font-syne text-sm font-bold text-bg hover:bg-gold2">Try again</button>
          </div>
        ) : ready && episode && isYouTubeId(episode.youtubeId) ? (
          <YouTubeEpisodePlayer
            key={episode.id}
            videoId={episode.youtubeId}
            title={`${title} - ${label}`}
            startAt={startAt}
            next={nextInfo}
            onPlay={() => onStartWatch(episode.id)}
            onTimeUpdate={(seconds, duration) => {
              if (Math.abs(seconds - lastSaved.current) >= 10) save(seconds, duration);
            }}
            onCheckpoint={save}
          />
        ) : episode && !playable(episode) ? (
          <div className="relative flex aspect-video flex-col items-center justify-center gap-4 overflow-hidden p-6 text-center">
            {series && <div className="absolute inset-0 opacity-30"><SeriesArt series={series} wide /></div>}
            <div className="absolute inset-0 bg-black/60" />
            <p className="relative max-w-lg font-noto text-sm text-white/80">
              {series?.source === "official_external"
                ? "This anime streams free on the rightsholder's official channel. Availability depends on your region; ÍléOtaku doesn't host or charge for it."
                : "This film is watched on its creator's official site, with its original soundtrack and credits."}
            </p>
            {episode.officialUrl && (
              <a href={episode.officialUrl} target="_blank" rel="noopener noreferrer" className="relative inline-flex items-center gap-2 rounded-md bg-gold px-5 py-2.5 font-syne text-sm font-bold text-bg hover:bg-gold2">
                <ExternalLink className="h-4 w-4" /> {series?.source === "official_external" ? "Open official YouTube playlist" : "Open the official release"}
              </a>
            )}
          </div>
        ) : (
          <div className="flex aspect-video items-center justify-center"><span className="h-12 w-12 animate-spin rounded-full border-2 border-white/20 border-t-gold" /></div>
        )}
      </div>

      <div className="mx-auto grid max-w-screen-xl gap-8 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0">
          <Link href={seriesHref(id)} className="inline-flex items-center gap-1.5 font-syne text-xs font-bold uppercase tracking-[.2em] text-gold hover:text-gold2">
            <ArrowLeft className="h-3.5 w-3.5" /> {title}
          </Link>
          <h1 className="mt-2 font-syne text-xl font-bold leading-snug sm:text-2xl">{label}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 font-noto text-xs text-white/60">
            <RatingBadge series={series} />
            {episode?.durationSeconds ? <span>{minutes(episode.durationSeconds)}</span> : null}
            {episode?.subtitles?.length ? <span>Subtitles: {episode.subtitles.map((s) => s.label).join(", ")}</span> : null}
            {series?.audioLanguage && <span>Audio: {series.audioLanguage}</span>}
          </div>
          {(episode?.synopsis || series?.synopsis) && (
            <p className="mt-4 max-w-3xl font-noto text-sm leading-relaxed text-white/75">{episode?.synopsis || series?.synopsis}</p>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" onClick={() => {
              setInMyList(user?.uid ?? null, id, !inList)
                .then(() => toast.success(inList ? "Removed from My List" : "Added to My List"))
                .catch(() => toast.error("Couldn't update My List."));
            }} className={`inline-flex items-center gap-2 rounded-md px-4 py-2 font-syne text-xs font-bold uppercase tracking-wide ring-1 ${inList ? "text-gold ring-gold" : "ring-white/30 hover:bg-white/10"}`}>
              {inList ? <BookmarkCheck className="h-4 w-4" /> : <BookmarkPlus className="h-4 w-4" />}{inList ? "In My List" : "My List"}
            </button>
            <button type="button" onClick={() => void share()} className="inline-flex items-center gap-2 rounded-md px-4 py-2 font-syne text-xs font-bold uppercase tracking-wide ring-1 ring-white/30 hover:bg-white/10">
              <Share2 className="h-4 w-4" /> Share
            </button>
            <button type="button" onClick={() => void reportCopyright()} disabled={reporting} className="inline-flex items-center gap-2 rounded-md px-4 py-2 font-noto text-xs text-white/60 hover:text-clay2">
              <Flag className="h-4 w-4" /> {reporting ? "Sending…" : "Report"}
            </button>
          </div>
          {series && (
            <p className="mt-6 font-noto text-[11px] text-white/40">
              {(series.attribution || `© ${series.creatorName}`).replace(/\.$/, "")}.{" "}
              {isYouTubeId(episode?.youtubeId)
                ? "Streamed free from the rightsholder's official YouTube channel. YouTube hosts the video and may show ads; availability depends on your region."
                : "Streaming only — episodes can't be downloaded, and recordings carry your account watermark."}
            </p>
          )}
        </div>

        <aside className="min-w-0 space-y-5">
          {next && (
            <div>
              <h2 className="mb-2 font-syne text-sm font-bold uppercase tracking-wider text-white/70">Next episode</h2>
              <Link href={watchHref(id, next.id)} replace className="group/n flex gap-3 rounded-lg p-1 hover:bg-white/5">
                <div className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-md bg-bg3">
                  {next.thumbnailUrl && <img src={next.thumbnailUrl} alt="" draggable={false} className="h-full w-full object-cover" />}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition group-hover/n:opacity-100"><Play className="h-6 w-6 fill-white" /></span>
                </div>
                <div className="min-w-0 py-1">
                  <p className="font-noto text-[11px] font-semibold uppercase tracking-wider text-gold">{episodeLabel(next)}</p>
                  <p className="line-clamp-2 font-syne text-sm font-semibold">{next.title}</p>
                  {next.durationSeconds > 0 && <p className="font-noto text-xs text-white/50">{minutes(next.durationSeconds)}</p>}
                </div>
              </Link>
            </div>
          )}
          {episodes.length > 1 && (
            <div>
              <h2 className="mb-2 font-syne text-sm font-bold uppercase tracking-wider text-white/70">Episodes</h2>
              <ol className="max-h-[60vh] space-y-1 overflow-y-auto pr-1" data-testid="watch-episode-list">
                {episodes.map((ep) => {
                  const m = library.progress[id]?.episodes?.[ep.id];
                  const pct = m?.done ? 100 : m && m.d ? (m.p / m.d) * 100 : 0;
                  const current = ep.id === episodeId;
                  const inner = (
                    <>
                      <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded bg-bg3">
                        {ep.thumbnailUrl && <img src={ep.thumbnailUrl} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />}
                        {current && <span className="absolute inset-0 flex items-center justify-center bg-black/55 font-syne text-[10px] font-bold uppercase tracking-wider text-gold">Playing</span>}
                        {!current && isLocked(ep) && <span className="absolute right-1 top-1 inline-flex items-center gap-0.5 rounded bg-black/75 px-1 py-0.5 font-syne text-[9px] font-bold text-gold"><Lock className="h-2.5 w-2.5" />{coinsLabel(ep.price ?? 0)}</span>}
                        {pct > 0 && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-white/20"><span className="block h-full bg-gold" style={{ width: `${pct}%` }} /></span>}
                      </div>
                      <div className="min-w-0 py-0.5">
                        <p className="flex items-center gap-1 font-noto text-[11px] text-white/50">{episodeLabel(ep)}{m?.done && <Check className="h-3 w-3 text-gold" />}</p>
                        <p className={`line-clamp-2 font-noto text-xs ${current ? "text-gold" : "text-white/85"}`}>{ep.title}</p>
                      </div>
                    </>
                  );
                  return (
                    <li key={ep.id}>
                      {playable(ep) ? (
                        <Link href={watchHref(id, ep.id)} replace className={`flex gap-3 rounded-md p-1.5 ${current ? "bg-white/10" : "hover:bg-white/5"}`}>{inner}</Link>
                      ) : (
                        <a href={ep.officialUrl} target="_blank" rel="noopener noreferrer" className="flex gap-3 rounded-md p-1.5 hover:bg-white/5">{inner}</a>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Bell, BellRing, Check, CheckCircle2, ListVideo, Lock, Play, RotateCcw, SkipForward, X } from "lucide-react";
import toast from "react-hot-toast";
import TikTokFeedItem from "./TikTokFeedItem";
import { PaidSeriesPart, PartPriceButton } from "./PaidParts";
import SeriesSheet from "./SeriesSheet";
import { useAuth } from "@/hooks/useAuth";
import { followSeries, getSeriesDetail, markPartWatched, type SeriesDetail } from "@/lib/seriesClient";
import { partLabel } from "@/lib/shortSeries";

const AUTOPLAY_KEY = "ileotaku.seriesAutoplay";
const COUNTDOWN_SECONDS = 4;
/** Parts kept mounted either side of the one on screen. */
const WINDOW = 2;
/** Seconds on a part before it counts as watched. */
const WATCHED_AFTER_MS = 3000;

/** The autoplay preference lives in localStorage, shared across tabs. */
const autoplayListeners = new Set<() => void>();
function subscribeAutoplay(cb: () => void) {
  autoplayListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => { autoplayListeners.delete(cb); window.removeEventListener("storage", cb); };
}
function readAutoplay(): boolean {
  try { return localStorage.getItem(AUTOPLAY_KEY) !== "off"; } catch { return true; }
}
function writeAutoplay(on: boolean) {
  try { localStorage.setItem(AUTOPLAY_KEY, on ? "on" : "off"); } catch { /* private mode */ }
  autoplayListeners.forEach((cb) => cb());
}

/**
 * Binge a series in order: swipe between parts, the next part starts by itself
 * when one ends (with a short "Up next" countdown you can skip or cancel), and
 * what you watch is remembered so "Continue" picks up where you left off.
 */
export default function SeriesPlayer({ seriesId }: { seriesId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const [detail, setDetail] = useState<SeriesDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [watched, setWatched] = useState<Set<number>>(new Set());
  const [following, setFollowing] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [countdown, setCountdown] = useState<{ from: number; left: number } | null>(null);
  const [finished, setFinished] = useState(false);
  const autoplay = useSyncExternalStore(subscribeAutoplay, readAutoplay, () => true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef(false);

  // Re-read the series after an unlock or a price change (access and prices come from the server).
  const reload = useCallback(() => {
    getSeriesDetail(seriesId, { fresh: true }).then(setDetail).catch(() => {});
  }, [seriesId]);

  useEffect(() => {
    let alive = true;
    getSeriesDetail(seriesId, { fresh: true })
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        setWatched(new Set(d.viewer.watched));
        setFollowing(d.viewer.following);
      })
      .catch((e: unknown) => { if (alive) setError(e instanceof Error ? e.message : "Couldn't load this series."); });
    return () => { alive = false; };
  }, [seriesId, user?.uid]);

  const posts = useMemo(() => detail?.posts ?? [], [detail]);
  const total = posts.length;

  const scrollToIndex = useCallback((index: number, smooth = true) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-part-index="${index}"]`);
    el?.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
  }, []);

  // Open on the requested part (?part=N), else where the viewer left off.
  useEffect(() => {
    if (!detail || startedRef.current || total === 0) return;
    startedRef.current = true;
    const requested = Number(searchParams.get("part"));
    const part = Number.isInteger(requested) && requested >= 1 && requested <= total ? requested : detail.viewer.resumePart;
    const index = Math.min(total - 1, Math.max(0, part - 1));
    setActive(index);
    requestAnimationFrame(() => scrollToIndex(index, false));
  }, [detail, total, searchParams, scrollToIndex]);

  // Which part is on screen.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || total === 0) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const index = Number((entry.target as HTMLElement).dataset.partIndex);
        setActive((prev) => {
          if (prev !== index) { setCountdown(null); setFinished(false); }
          return index;
        });
      }
    }, { root, threshold: 0.6 });
    root.querySelectorAll("[data-part-index]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [total]);

  // Keep the URL on the current part (shareable, and Back returns here), and count it as watched after a moment.
  useEffect(() => {
    if (total === 0 || !startedRef.current) return;
    const part = active + 1;
    const url = new URL(window.location.href);
    url.searchParams.set("part", String(part));
    window.history.replaceState(window.history.state, "", url.toString());
    const timer = setTimeout(() => {
      setWatched((prev) => (prev.has(part) ? prev : new Set(prev).add(part)));
      void markPartWatched(seriesId, part);
    }, WATCHED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [active, total, seriesId]);

  // "Up next" countdown (left < 0: autoplay off, wait for a tap).
  useEffect(() => {
    if (!countdown || countdown.left < 0) return;
    const t = setTimeout(() => {
      if (countdown.left <= 1) { setCountdown(null); scrollToIndex(countdown.from + 1); }
      else setCountdown({ ...countdown, left: countdown.left - 1 });
    }, 1000);
    return () => clearTimeout(t);
  }, [countdown, scrollToIndex]);

  function handleEnded(index: number) {
    if (index !== active) return;
    setWatched((prev) => new Set(prev).add(index + 1));
    if (index >= total - 1) { setFinished(true); return; }
    if (autoplay) setCountdown({ from: index, left: COUNTDOWN_SECONDS });
    else setCountdown({ from: index, left: -1 });
  }

  function toggleAutoplay() {
    const next = !autoplay;
    writeAutoplay(next);
    toast.success(next ? "Next part plays automatically." : "Autoplay off.");
  }

  async function toggleFollow() {
    if (!user) { toast.error("Sign in to follow series."); return; }
    try {
      const next = await followSeries(seriesId, !following);
      setFollowing(next);
      toast.success(next ? "Following. We'll tell you when a new part drops." : "Unfollowed.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't update. Try again."); }
  }

  function goBack() {
    if (window.history.length > 1) router.back();
    else router.push("/feed?tab=ai");
  }

  const series = detail?.series;
  const isOwner = !!user && series?.ownerUid === user.uid;

  if (error) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center gap-3 bg-[#080706] px-6 text-center text-white">
        <ListVideo className="h-8 w-8 text-white/50" />
        <p className="font-noto text-sm text-white/70">{error}</p>
        <Link href="/feed?tab=ai" className="btn-primary">Back to AI Shorts</Link>
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] max-h-[100dvh] min-h-0 w-full overflow-hidden bg-[#080706] text-white">
      <div className="relative flex min-w-0 flex-1 flex-col items-center">
        {/* Header */}
        <div className="absolute inset-x-0 top-0 z-40 flex items-center gap-2 bg-gradient-to-b from-black/75 to-transparent px-3 pb-6 pt-3 md:static md:max-w-[500px] md:bg-none md:px-0 md:pb-2">
          <button type="button" onClick={goBack} aria-label="Back" className="rounded-full p-2 hover:bg-white/10"><ArrowLeft className="h-5 w-5" /></button>
          <div className="min-w-0 flex-1">
            <p className="truncate font-syne text-[15px] font-bold">{series?.title ?? "Series"}</p>
            <p className="font-noto text-[11px] text-white/70">
              {total ? partLabel(active + 1, total) : "Loading…"}{series?.complete ? " · Complete" : ""}
            </p>
          </div>
          <button type="button" onClick={toggleAutoplay} aria-pressed={autoplay} title="Play the next part automatically"
            className={`rounded-full px-2.5 py-1.5 font-noto text-[11px] font-semibold ${autoplay ? "bg-white/15 text-white" : "bg-white/5 text-white/60"}`}>
            Autoplay {autoplay ? "on" : "off"}
          </button>
          <button type="button" onClick={() => setSheetOpen(true)} aria-label="All parts" className="rounded-full p-2 hover:bg-white/10 lg:hidden"><ListVideo className="h-5 w-5" /></button>
        </div>

        <div ref={scrollRef} data-feed-scroll
          className="h-full min-h-0 w-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain md:h-[calc(100%-4.5rem)] md:max-w-[500px] md:rounded-[28px] md:border md:border-white/10 md:shadow-[0_24px_70px_rgba(0,0,0,0.65)]">
          {!detail && (
            <div className="flex h-full w-full items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
            </div>
          )}
          {detail && total === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
              <ListVideo className="h-8 w-8 text-white/50" />
              <p className="font-noto text-sm text-white/70">No parts yet.</p>
            </div>
          )}
          {posts.map((post, index) => (
            <div key={post.id} data-part-index={index} className="relative h-full min-h-0 w-full shrink-0 snap-start snap-always">
              {Math.abs(index - active) <= WINDOW ? (
                post.paidMedia === true ? (
                  <PaidSeriesPart seriesId={seriesId} post={post} onUnlocked={reload} render={(playable) => (
                    <TikTokFeedItem post={playable} isSaved={false} onDeleted={() => router.refresh()}
                      feedActive={!sheetOpen && index === active} onPlaybackEnded={() => handleEnded(index)} seriesPartCount={total} />
                  )} />
                ) : (
                  <TikTokFeedItem post={post} isSaved={false} onDeleted={() => router.refresh()}
                    feedActive={!sheetOpen && index === active} onPlaybackEnded={() => handleEnded(index)} seriesPartCount={total} />
                )
              ) : (
                <div aria-hidden className="h-full w-full bg-[#060606] md:rounded-[27px]" />
              )}

              {countdown && countdown.from === index && (
                <div className="absolute inset-x-4 bottom-28 z-30 rounded-2xl border border-white/10 bg-black/80 p-4 backdrop-blur">
                  <p className="font-noto text-xs text-white/70">Up next</p>
                  <p className="font-syne text-base font-bold">{partLabel(index + 2, total)}</p>
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={() => { setCountdown(null); scrollToIndex(index + 1); }} className="btn-primary inline-flex flex-1 items-center justify-center gap-1.5 py-2">
                      <SkipForward className="h-4 w-4" /> {countdown.left > 0 ? `Playing in ${countdown.left}` : "Play next part"}
                    </button>
                    <button type="button" onClick={() => setCountdown(null)} aria-label="Cancel" className="rounded-xl border border-white/15 px-3"><X className="h-4 w-4" /></button>
                  </div>
                </div>
              )}

              {finished && index === total - 1 && (
                <div className="absolute inset-x-4 bottom-28 z-30 rounded-2xl border border-white/10 bg-black/85 p-4 text-center backdrop-blur">
                  <CheckCircle2 className="mx-auto h-6 w-6 text-green2" />
                  <p className="mt-1 font-syne text-base font-bold">{series?.complete ? "You finished the series" : "You're all caught up"}</p>
                  <p className="font-noto text-xs text-white/70">
                    {series?.complete ? `All ${total} parts watched.` : following ? "We'll tell you when the next part drops." : "Follow to hear when the next part drops."}
                  </p>
                  <div className="mt-3 flex justify-center gap-2">
                    {!isOwner && !series?.complete && !following && (
                      <button type="button" onClick={toggleFollow} className="btn-primary inline-flex items-center gap-1.5 px-4 py-2"><Bell className="h-4 w-4" /> Follow series</button>
                    )}
                    <button type="button" onClick={() => { setFinished(false); scrollToIndex(0); }} className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 px-4 py-2 font-noto text-sm">
                      <RotateCcw className="h-4 w-4" /> From Part 1
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Desktop: every part alongside the player */}
      <aside className="hidden w-[300px] shrink-0 flex-col overflow-y-auto border-l border-white/10 px-4 py-5 lg:flex">
        {series && (
          <>
            <p className="font-syne text-base font-bold">{series.title}</p>
            <p className="mt-0.5 font-noto text-xs text-white/60">{series.ownerName} · {total} {total === 1 ? "part" : "parts"}</p>
            {series.description && <p className="mt-2 font-noto text-xs leading-relaxed text-white/70">{series.description}</p>}
            {!isOwner && (
              <button type="button" onClick={toggleFollow}
                className={`mt-3 inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 font-noto text-sm font-semibold ${following ? "border-gold/40 bg-gold/10 text-gold" : "border-white/15"}`}>
                {following ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />} {following ? "Following" : "Follow series"}
              </button>
            )}
            <ol className="mt-4 flex flex-col gap-1">
              {posts.map((p, i) => (
                <li key={p.id} className="flex items-center gap-1">
                  <button type="button" onClick={() => scrollToIndex(i)}
                    className={`flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-white/5 ${i === active ? "bg-white/[0.08]" : ""}`}>
                    <div className="h-14 w-10 shrink-0 overflow-hidden rounded-md bg-white/5">
                      {(p.videoCoverUrl || p.videoPosterUrl)
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={p.videoCoverUrl || p.videoPosterUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                        : <div className="flex h-full items-center justify-center"><Play className="h-3.5 w-3.5 text-white/40" /></div>}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={`font-syne text-[13px] font-bold ${i === active ? "text-gold" : ""}`}>{partLabel(i + 1)}</p>
                      <p className="line-clamp-1 font-noto text-[11px] text-white/60">{p.content}</p>
                    </div>
                    {p.paidAccess === "locked" && <Lock className="h-3.5 w-3.5 shrink-0 text-gold" aria-label={`Paid part, ${p.paidPrice ?? 0} coins`} />}
                    {watched.has(i + 1) && <Check className="h-3.5 w-3.5 shrink-0 text-green2" aria-label="Watched" />}
                  </button>
                  {isOwner && (
                    <PartPriceButton seriesId={seriesId} postId={p.id} part={i + 1} price={p.paidPrice ?? 0} paidMedia={p.paidMedia === true} onSaved={reload} />
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
      </aside>

      {sheetOpen && <SeriesSheet seriesId={seriesId} open={sheetOpen} onClose={() => setSheetOpen(false)} currentPart={active + 1} />}
    </div>
  );
}

"use client";
/* eslint-disable @next/next/no-img-element -- YouTube stills are already sized by YouTube. */
import { useEffect, useRef, useState } from "react";
import { ExternalLink, SkipForward } from "lucide-react";
import { youtubeWatchUrl } from "@/lib/animationCatalog";

/**
 * Plays an episode that the rightsholder publishes free on its own YouTube channel, through
 * YouTube's official embedded player (privacy-enhanced domain). YouTube hosts the stream, shows
 * its own controls and ads, and enforces the owner's region and embedding settings; ÍléOtaku
 * only tracks where the viewer got to so Continue Watching and Up Next work.
 */

interface YTPlayer {
  getCurrentTime(): number;
  getDuration(): number;
  destroy(): void;
}
interface YTNamespace {
  Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayer;
}
declare global {
  interface Window { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void }
}

let apiPromise: Promise<YTNamespace> | null = null;
function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { previous?.(); if (window.YT) resolve(window.YT); };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.async = true;
    s.onerror = () => { apiPromise = null; reject(new Error("YouTube player unavailable")); };
    document.head.appendChild(s);
  });
  return apiPromise;
}

const ERROR_TEXT: Record<number, string> = {
  2: "This video link is invalid.",
  5: "This video can't play in this browser.",
  100: "The rightsholder has removed or made this video private.",
  101: "The rightsholder doesn't allow this video to play outside YouTube.",
  150: "The rightsholder doesn't allow this video to play outside YouTube, or it isn't available in your region.",
};

export default function YouTubeEpisodePlayer({
  videoId, title, startAt = 0, next, onPlay, onTimeUpdate, onCheckpoint,
}: {
  videoId: string;
  title: string;
  startAt?: number;
  next?: { label: string; title: string; thumbnail?: string; go: () => void } | null;
  onPlay?: () => void;
  onTimeUpdate?: (seconds: number, duration: number) => void;
  onCheckpoint?: (seconds: number, duration: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [countdown, setCountdown] = useState(8);
  const callbacks = useRef({ onPlay, onTimeUpdate, onCheckpoint });
  useEffect(() => { callbacks.current = { onPlay, onTimeUpdate, onCheckpoint }; });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const hostEl = host.current;
    const checkpoint = () => {
      const p = player.current;
      if (!p) return;
      try { const d = p.getDuration(); if (d) callbacks.current.onCheckpoint?.(p.getCurrentTime(), d); } catch { /* not ready */ }
    };
    loadYouTubeApi().then((YT) => {
      if (cancelled || !hostEl) return;
      const mount = document.createElement("div");
      hostEl.appendChild(mount);
      player.current = new YT.Player(mount, {
        host: "https://www.youtube-nocookie.com",
        videoId,
        width: "100%",
        height: "100%",
        playerVars: {
          autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3,
          start: Math.max(0, Math.floor(startAt)), origin: window.location.origin,
        },
        events: {
          onStateChange: (e: { data: number }) => {
            if (e.data === 1) { // playing
              setEnded(false);
              callbacks.current.onPlay?.();
              clearInterval(timer);
              timer = setInterval(() => {
                const p = player.current;
                if (!p) return;
                try { const d = p.getDuration(); if (d) callbacks.current.onTimeUpdate?.(p.getCurrentTime(), d); } catch { /* not ready */ }
              }, 1000);
            } else {
              clearInterval(timer);
              if (e.data === 2) checkpoint(); // paused
              if (e.data === 0) { checkpoint(); setCountdown(8); setEnded(true); } // ended
            }
          },
          onError: (e: { data: number }) => setError(ERROR_TEXT[e.data] || "This video couldn't be played here."),
        },
      });
    }).catch(() => { if (!cancelled) setError("The YouTube player couldn't load. Check your connection."); });
    const onHide = () => { if (document.visibilityState === "hidden") checkpoint(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
      checkpoint();
      try { player.current?.destroy(); } catch { /* already gone */ }
      player.current = null;
      if (hostEl) hostEl.innerHTML = "";
    };
    // startAt is only read when the player is created for this video.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  // Up next after the episode ends.
  useEffect(() => {
    if (!ended || !next) return;
    const t = setInterval(() => setCountdown((c) => c - 1), 1000);
    return () => clearInterval(t);
  }, [ended, next]);
  useEffect(() => {
    if (ended && next && countdown <= 0) next.go();
  }, [ended, next, countdown]);

  return (
    <div className="relative aspect-video w-full overflow-hidden bg-black" data-ileotaku-video-player data-testid="youtube-player">
      <div ref={host} className="absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full" title={title} />
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/90 p-6 text-center">
          <p className="max-w-md font-noto text-sm text-white/80">{error}</p>
          <a href={youtubeWatchUrl(videoId)} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-md bg-gold px-5 py-2.5 font-syne text-sm font-bold text-bg hover:bg-gold2">
            <ExternalLink className="h-4 w-4" /> Watch on YouTube
          </a>
        </div>
      )}
      {ended && next && !error && (
        <div className="absolute bottom-4 right-4 w-72 overflow-hidden rounded-lg bg-black/85 ring-1 ring-white/15 backdrop-blur" data-testid="youtube-up-next">
          {next.thumbnail && <img src={next.thumbnail} alt="" className="aspect-video w-full object-cover" draggable={false} />}
          <div className="p-3">
            <p className="font-noto text-[11px] font-semibold uppercase tracking-wider text-gold">Up next · {next.label} in {Math.max(0, countdown)}s</p>
            <p className="line-clamp-2 font-syne text-sm font-semibold text-white">{next.title}</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={next.go} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-gold px-3 py-2 font-syne text-xs font-bold text-bg">
                <SkipForward className="h-3.5 w-3.5" /> Play now
              </button>
              <button type="button" onClick={() => setEnded(false)} className="rounded-md px-3 py-2 font-noto text-xs text-white/70 ring-1 ring-white/25">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

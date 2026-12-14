"use client";
/* eslint-disable @next/next/no-img-element -- artwork and stills come from Cloudinary/Commons already sized by URL transforms; re-optimising them through next/image would double the image bill. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type Hls from "hls.js";
import {
  ArrowLeft, Captions, Check, ChevronLeft, ChevronRight, Loader2, Maximize, Minimize, Pause, Play,
  RotateCcw, RotateCw, Settings, SkipForward, Volume1, Volume2, VolumeX,
} from "lucide-react";
import type { EpisodePlayback, SubtitleTrack } from "@/lib/animationCatalog";

export interface NextEpisode {
  label: string;
  title: string;
  thumbnail?: string;
  go: () => void;
}

interface CinematicPlayerProps {
  playback: EpisodePlayback;
  poster?: string;
  title?: string;
  subtitle?: string;
  startAt?: number;
  intro?: { start: number; end: number } | null;
  creditsStart?: number;
  subtitles?: SubtitleTrack[];
  next?: NextEpisode | null;
  /** The signed-in viewer's handle, drawn faintly over the picture so recordings carry it. */
  watermark?: string | null;
  autoPlay?: boolean;
  onBack?: () => void;
  onPlay?: () => void;
  onTimeUpdate?: (seconds: number, duration: number) => void;
  /** Pauses, seeks, tab switches and the end: good moments to save the position. */
  onCheckpoint?: (seconds: number, duration: number) => void;
  /** The file stopped loading, e.g. a paid episode's signed link expired. Return true if a new link is coming. */
  onSourceError?: () => boolean;
}

/** Stable empty default: a fresh [] per render would re-run the subtitle loader forever. */
const NO_SUBTITLES: SubtitleTrack[] = [];
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
const AUTOPLAY_KEY = "ileotaku-screen-autoplay";
const SUB_KEY = "ileotaku-screen-subtitles";
const VOLUME_KEY = "ileotaku-screen-volume";
const NEXT_COUNTDOWN = 8;

function readPref(key: string): string | null {
  try { return typeof window === "undefined" ? null : localStorage.getItem(key); } catch { return null; }
}

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** A still of the moment under the scrubber, cut by Cloudinary from our own streams. */
function previewFrame(file: string, t: number): string | null {
  if (!file.includes("res.cloudinary.com") || !file.includes("/video/upload/q_auto/")) return null;
  const at = Math.max(0, Math.round(t / 5) * 5);
  return file.replace("/video/upload/q_auto/", `/video/upload/so_${at},w_256,h_144,c_fill,q_auto:low/`).replace(/\.mp4$/, ".jpg");
}

type Source = "hls" | "native-hls" | "file";
type Panel = null | "main" | "quality" | "speed" | "subtitles";

/**
 * ÍléOtaku Screen's player. Every control is ours: the browser's own controls, download button,
 * picture-in-picture, casting and context menu are never offered. Streams arrive as adaptive HLS
 * assembled in memory (the page holds a blob:, not a file URL), and signed-in viewers see a faint
 * moving watermark of their handle. None of this is DRM: a determined person can still record their
 * screen, which is why the watermark exists.
 */
export default function CinematicPlayer({
  playback, poster, title, subtitle, startAt = 0, intro, creditsStart, subtitles = NO_SUBTITLES, next, watermark,
  autoPlay = false, onBack, onPlay, onTimeUpdate, onCheckpoint, onSourceError,
}: CinematicPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTap = useRef<{ at: number; x: number } | null>(null);
  const pendingSeek = useRef<number | null>(startAt > 0 ? startAt : null);
  const fallbackRef = useRef<() => void>(() => {});
  const cbs = useRef({ onPlay, onTimeUpdate, onCheckpoint, onSourceError, next });
  useEffect(() => { cbs.current = { onPlay, onTimeUpdate, onCheckpoint, onSourceError, next }; }, [onPlay, onTimeUpdate, onCheckpoint, onSourceError, next]);

  const [source, setSource] = useState<Source>("file");
  const [levels, setLevels] = useState<{ index: number; height: number }[]>([]);
  const [level, setLevel] = useState(-1);
  const [autoLevel, setAutoLevel] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [panel, setPanel] = useState<Panel>(null);
  const [speed, setSpeed] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [ripple, setRipple] = useState<{ side: "left" | "right"; key: number } | null>(null);
  const [resumedFrom, setResumedFrom] = useState<number | null>(null);
  const [autoplayNext, setAutoplayNext] = useState(() => readPref(AUTOPLAY_KEY) !== "0");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [subLang, setSubLang] = useState<string>(() => {
    const lang = readPref(SUB_KEY);
    return lang && subtitles.some((s) => s.lang === lang) ? lang : "off";
  });
  const [subUrls, setSubUrls] = useState<Record<string, string>>({});
  const [mark, setMark] = useState({ x: 12, y: 14 });
  const [failed, setFailed] = useState(false);

  // Saved volume (the video's volumechange event updates our state).
  useEffect(() => {
    const v = Number(readPref(VOLUME_KEY));
    if (Number.isFinite(v) && v > 0 && v <= 1 && videoRef.current) videoRef.current.volume = v;
  }, []);

  // Source: adaptive HLS through hls.js (MSE), Safari's own HLS, or the file as a last resort.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let cancelled = false;
    let hls: Hls | null = null;
    let recovered = false;
    const switchToFile = () => {
      if (cancelled) return;
      if (v.currentTime > 1) pendingSeek.current = v.currentTime;
      hls?.destroy();
      hls = null;
      hlsRef.current = null;
      setLevels([]);
      setSource("file");
      v.src = playback.file;
      v.load();
    };
    fallbackRef.current = switchToFile;
    setFailed(false);
    (async () => {
      if (playback.hls) {
        const { default: HlsCtor } = await import("hls.js");
        if (cancelled) return;
        if (HlsCtor.isSupported()) {
          hls = new HlsCtor({ capLevelToPlayerSize: true, maxBufferLength: 30, startLevel: -1 });
          hlsRef.current = hls;
          hls.on(HlsCtor.Events.MANIFEST_PARSED, (_e, data) => {
            setLevels(data.levels.map((l, index) => ({ index, height: l.height })).filter((l) => l.height > 0).sort((a, b) => b.height - a.height));
          });
          hls.on(HlsCtor.Events.LEVEL_SWITCHED, (_e, data) => setAutoLevel(data.level));
          hls.on(HlsCtor.Events.ERROR, (_e, data) => {
            if (!data.fatal) return;
            if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && !recovered) {
              recovered = true;
              hls?.recoverMediaError();
            } else {
              switchToFile();
            }
          });
          hls.loadSource(playback.hls);
          hls.attachMedia(v);
          setSource("hls");
          return;
        }
        if (v.canPlayType("application/vnd.apple.mpegurl")) {
          v.src = playback.hls;
          setSource("native-hls");
          return;
        }
      }
      switchToFile();
    })();
    return () => {
      cancelled = true;
      hls?.destroy();
      hlsRef.current = null;
    };
  }, [playback.hls, playback.file]);

  // Subtitles are fetched and handed to the video as same-origin blobs, so they never need the
  // video host to allow cross-origin tracks.
  useEffect(() => {
    if (!subtitles.length) return;
    let live = true;
    const made: string[] = [];
    (async () => {
      const entries = await Promise.all(subtitles.map(async (s) => {
        try {
          const res = await fetch(s.url);
          if (!res.ok) return null;
          const url = URL.createObjectURL(new Blob([await res.text()], { type: "text/vtt" }));
          made.push(url);
          return [s.lang, url] as const;
        } catch { return null; }
      }));
      if (live) setSubUrls(Object.fromEntries(entries.filter((e): e is readonly [string, string] => !!e)));
    })();
    return () => { live = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [subtitles]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    for (const track of Array.from(v.textTracks)) track.mode = track.language === subLang ? "showing" : "disabled";
  }, [subLang, subUrls]);

  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener("fullscreenchange", update);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (tapTimer.current) clearTimeout(tapTimer.current);
    };
  }, []);

  // Leaving the tab is a checkpoint.
  useEffect(() => {
    const save = () => {
      const v = videoRef.current;
      if (v && v.currentTime > 0) cbs.current.onCheckpoint?.(v.currentTime, v.duration || 0);
    };
    const onHide = () => { if (document.visibilityState === "hidden") save(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", save);
    return () => { save(); document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", save); };
  }, []);

  // The watermark drifts so it can't be cropped or blurred out of a recording in one place.
  useEffect(() => {
    if (!watermark) return;
    const id = setInterval(() => setMark({ x: 8 + Math.random() * 62, y: 10 + Math.random() * 62 }), 22_000);
    return () => clearInterval(id);
  }, [watermark]);

  // Lock-screen / headset controls.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: subtitle || title || "ÍléOtaku Screen",
        artist: title || "ÍléOtaku Screen",
        album: "ÍléOtaku Screen",
        artwork: poster ? [{ src: poster, sizes: "640x360" }] : [],
      });
      const nudge = (d: number) => { const v = videoRef.current; if (v) v.currentTime = Math.max(0, v.currentTime + d); };
      navigator.mediaSession.setActionHandler("seekbackward", () => nudge(-10));
      navigator.mediaSession.setActionHandler("seekforward", () => nudge(10));
      navigator.mediaSession.setActionHandler("nexttrack", next ? () => cbs.current.next?.go() : null);
    } catch { /* unsupported action */ }
  }, [title, subtitle, poster, next]);

  const reveal = useCallback(() => {
    setShowControls(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      const v = videoRef.current;
      if (v && !v.paused) { setShowControls(false); setPanel(null); }
    }, 3200);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) void v.play().catch(() => setPlaying(false));
    else v.pause();
  }, []);

  function seek(seconds: number) {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration - 0.25, seconds));
    setCurrent(v.currentTime);
    reveal();
  }
  function seekBy(delta: number) {
    const v = videoRef.current;
    if (v) seek(v.currentTime + delta);
  }
  function setAudio(nextVolume: number) {
    const v = videoRef.current;
    if (!v) return;
    const n = Math.max(0, Math.min(1, nextVolume));
    v.volume = n;
    v.muted = n === 0;
    try { if (n > 0) localStorage.setItem(VOLUME_KEY, String(n)); } catch { /* ignore */ }
    reveal();
  }
  function toggleMute() {
    const v = videoRef.current;
    if (!v) return;
    if (v.muted || v.volume === 0) { v.muted = false; if (v.volume === 0) v.volume = 1; }
    else v.muted = true;
    reveal();
  }
  async function toggleFullscreen() {
    const shell = shellRef.current;
    const v = videoRef.current;
    if (!shell) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (shell.requestFullscreen) {
        await shell.requestFullscreen({ navigationUI: "hide" });
        const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
        await orientation.lock?.("landscape").catch(() => {});
      } else {
        (v as HTMLVideoElement & { webkitEnterFullscreen?: () => void } | null)?.webkitEnterFullscreen?.();
      }
    } catch { /* unsupported: the inline player still works */ }
    reveal();
  }
  function chooseLevel(index: number) {
    const hls = hlsRef.current;
    if (hls) hls.currentLevel = index;
    setLevel(index);
    setPanel(null);
  }
  function chooseSpeed(value: number) {
    if (videoRef.current) videoRef.current.playbackRate = value;
    setSpeed(value);
    setPanel(null);
  }
  function chooseSubtitles(lang: string) {
    setSubLang(lang);
    try { localStorage.setItem(SUB_KEY, lang); } catch { /* ignore */ }
    setPanel(null);
  }
  function toggleAutoplay() {
    setAutoplayNext((on) => {
      try { localStorage.setItem(AUTOPLAY_KEY, on ? "0" : "1"); } catch { /* ignore */ }
      return !on;
    });
  }

  const introActive = !!intro && current >= intro.start && current < intro.end - 1;
  const creditsAt = creditsStart && creditsStart > 0 && duration && creditsStart < duration ? creditsStart : duration ? Math.max(0, duration - 12) : Infinity;
  const nextVisible = !!next && !nextDismissed && started && duration > 0 && current >= creditsAt;

  // Up-next countdown once the credits roll.
  const countdownActive = nextVisible && autoplayNext && playing;
  useEffect(() => {
    if (!countdownActive) return;
    const began = Date.now();
    const id = setInterval(() => {
      const left = NEXT_COUNTDOWN - Math.floor((Date.now() - began) / 1000);
      setCountdown(left);
      if (left <= 0) { clearInterval(id); cbs.current.next?.go(); }
    }, 250);
    return () => { clearInterval(id); setCountdown(null); };
  }, [countdownActive]);
  const shownCountdown = countdownActive ? countdown ?? NEXT_COUNTDOWN : null;

  function handleKeys(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest("input, select, textarea")) return;
    const key = event.key;
    const lower = key.toLowerCase();
    let handled = true;
    if (key === " " || lower === "k") togglePlay();
    else if (lower === "j") seekBy(-10);
    else if (lower === "l") seekBy(10);
    else if (key === "ArrowLeft") seekBy(-5);
    else if (key === "ArrowRight") seekBy(5);
    else if (key === "ArrowUp") setAudio((videoRef.current?.volume ?? 1) + 0.1);
    else if (key === "ArrowDown") setAudio((videoRef.current?.volume ?? 1) - 0.1);
    else if (lower === "m") toggleMute();
    else if (lower === "f") void toggleFullscreen();
    else if (lower === "c" && subtitles.length) chooseSubtitles(subLang === "off" ? subtitles[0].lang : "off");
    else if (lower === "s" && introActive && intro) seek(intro.end);
    else if (lower === "n" && next) next.go();
    else if (key === ">" || key === "<") {
      const i = SPEEDS.indexOf(speed as (typeof SPEEDS)[number]);
      chooseSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i + (key === ">" ? 1 : -1)))]);
    } else if (/^[0-9]$/.test(key) && duration) seek((Number(key) / 10) * duration);
    else if (key === "Escape" && panel) setPanel(null);
    else handled = false;
    if (handled) { event.preventDefault(); reveal(); }
  }

  // Tap/click handling on the picture: desktop click = play/pause, double-click = fullscreen;
  // touch: tap = show/hide controls, double-tap on either side = ±10s.
  function onSurfacePointer(e: React.PointerEvent<HTMLDivElement>) {
    if (panel) { setPanel(null); return; }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const now = e.timeStamp;
    const prev = lastTap.current;
    const isDouble = !!prev && now - prev.at < 300;
    lastTap.current = { at: now, x };
    if (e.pointerType === "touch") {
      if (isDouble && (x < 0.38 || x > 0.62)) {
        if (tapTimer.current) clearTimeout(tapTimer.current);
        const side = x < 0.5 ? "left" : "right";
        seekBy(side === "left" ? -10 : 10);
        setRipple({ side, key: now });
        return;
      }
      if (tapTimer.current) clearTimeout(tapTimer.current);
      tapTimer.current = setTimeout(() => {
        if (showControls && playing) { setShowControls(false); setPanel(null); } else reveal();
      }, 240);
      return;
    }
    if (isDouble) {
      if (tapTimer.current) clearTimeout(tapTimer.current);
      void toggleFullscreen();
      return;
    }
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => togglePlay(), 200);
    reveal();
  }

  // Scrubber.
  function timeAt(clientX: number): number {
    const bar = barRef.current;
    if (!bar || !duration) return 0;
    const rect = bar.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * duration;
  }
  /** Where the preview bubble sits: under the pointer, kept inside the bar. */
  function previewX(clientX: number): number {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(70, Math.min(rect.width - 70, clientX - rect.left));
  }
  function onBarDown(e: React.PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setScrubbing(true);
    const t = timeAt(e.clientX);
    setCurrent(t);
    setHover({ x: previewX(e.clientX), t });
  }
  function onBarMove(e: React.PointerEvent<HTMLDivElement>) {
    const t = timeAt(e.clientX);
    setHover({ x: previewX(e.clientX), t });
    if (scrubbing) setCurrent(t);
    reveal();
  }
  function onBarUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!scrubbing) return;
    setScrubbing(false);
    seek(timeAt(e.clientX));
    cbs.current.onCheckpoint?.(timeAt(e.clientX), duration);
    if (e.pointerType === "touch") setHover(null);
  }

  const visible = showControls || !playing || scrubbing || !!panel;
  const pct = (n: number) => (duration > 0 ? Math.min(100, (n / duration) * 100) : 0);
  const preview = hover ? previewFrame(playback.file, hover.t) : null;
  const qualityLabel = useMemo(() => {
    if (source !== "hls" || !levels.length) return "Auto";
    if (level === -1) {
      const h = levels.find((l) => l.index === autoLevel)?.height;
      return h ? `Auto · ${h}p` : "Auto";
    }
    return `${levels.find((l) => l.index === level)?.height ?? ""}p`;
  }, [source, levels, level, autoLevel]);
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const subLabel = subLang === "off" ? "Off" : subtitles.find((s) => s.lang === subLang)?.label ?? "Off";

  return (
    <div
      ref={shellRef}
      tabIndex={0}
      role="region"
      aria-label={title ? `ÍléOtaku video player: ${title}` : "ÍléOtaku video player"}
      data-ileotaku-video-player
      data-ileotaku-no-media-menu
      onKeyDown={handleKeys}
      onMouseMove={reveal}
      onMouseLeave={() => { if (playing && !panel && !scrubbing) setShowControls(false); }}
      onContextMenu={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
      className={`screen-player group relative w-full select-none overflow-hidden bg-black text-white outline-none ${fullscreen ? "h-full" : "aspect-video"} ${visible ? "" : "cursor-none"}`}
    >
      <video
        ref={videoRef}
        poster={poster}
        playsInline
        preload="metadata"
        draggable={false}
        disablePictureInPicture
        disableRemotePlayback
        controlsList="nodownload noplaybackrate noremoteplayback"
        x-webkit-airplay="deny"
        onPlay={() => { setPlaying(true); setStarted(true); reveal(); cbs.current.onPlay?.(); }}
        onPause={(e) => {
          setPlaying(false);
          setShowControls(true);
          if (hideTimer.current) clearTimeout(hideTimer.current);
          cbs.current.onCheckpoint?.(e.currentTarget.currentTime, e.currentTarget.duration || 0);
        }}
        onEnded={(e) => {
          setPlaying(false);
          setShowControls(true);
          cbs.current.onCheckpoint?.(e.currentTarget.duration || 0, e.currentTarget.duration || 0);
          if (cbs.current.next && autoplayNext && !nextDismissed) cbs.current.next.go();
        }}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onError={() => {
          if (source === "native-hls") fallbackRef.current();
          else if (source === "file" && !cbs.current.onSourceError?.()) setFailed(true);
        }}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          setDuration(Number.isFinite(v.duration) ? v.duration : 0);
          const resume = pendingSeek.current;
          pendingSeek.current = null;
          if (resume && Number.isFinite(v.duration) && resume > 5 && resume < v.duration - 15) {
            v.currentTime = resume;
            if (resume === startAt) {
              setResumedFrom(resume);
              setTimeout(() => setResumedFrom(null), 7000);
            }
          }
          if (autoPlay) void v.play().catch(() => setPlaying(false));
        }}
        onDurationChange={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (!scrubbing) setCurrent(v.currentTime);
          if (v.buffered.length) setBuffered(v.buffered.end(v.buffered.length - 1));
          cbs.current.onTimeUpdate?.(v.currentTime, v.duration || 0);
        }}
        onVolumeChange={(e) => { setMuted(e.currentTarget.muted); setVolume(e.currentTarget.volume); }}
        onRateChange={(e) => setSpeed(e.currentTarget.playbackRate)}
        className="pointer-events-none h-full w-full object-contain"
      >
        {subtitles.map((s) => subUrls[s.lang] ? (
          <track key={s.lang} kind="subtitles" srcLang={s.lang} label={s.label} src={subUrls[s.lang]} />
        ) : null)}
      </video>

      {/* Viewer watermark + brand bug. */}
      <span aria-hidden className="pointer-events-none absolute right-3 top-3 font-cinzel text-sm text-white/35 sm:right-5 sm:top-4 sm:text-base">Í</span>
      {watermark && (
        <span
          aria-hidden
          className="pointer-events-none absolute whitespace-nowrap font-noto text-[10px] font-semibold tracking-wide text-white/[0.16] transition-all duration-[3000ms] sm:text-xs"
          style={{ left: `${mark.x}%`, top: `${mark.y}%` }}
        >
          {watermark} · ÍléOtaku
        </span>
      )}

      {/* Picture surface: taps, clicks, double-taps. */}
      <div className="absolute inset-0" onPointerUp={onSurfacePointer} data-testid="player-surface" />

      {ripple && (
        <div key={ripple.key} className={`pointer-events-none absolute inset-y-0 flex w-2/5 items-center justify-center ${ripple.side === "left" ? "left-0 rounded-r-full" : "right-0 rounded-l-full"} animate-[screenRipple_600ms_ease-out_forwards] bg-white/10`}>
          <span className="flex flex-col items-center gap-1 font-noto text-xs font-semibold">
            {ripple.side === "left" ? <RotateCcw className="h-7 w-7" /> : <RotateCw className="h-7 w-7" />}10 seconds
          </span>
        </div>
      )}

      {(waiting && started) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Loader2 className="h-12 w-12 animate-spin text-white/90" />
        </div>
      )}

      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 p-6 text-center">
          <p className="font-syne text-lg">This episode couldn&apos;t load.</p>
          <p className="max-w-sm font-noto text-sm text-white/70">Check your connection and try again.</p>
          <button type="button" className="rounded-full bg-white px-5 py-2 font-noto text-sm font-semibold text-black" onClick={() => { setFailed(false); videoRef.current?.load(); }}>Retry</button>
        </div>
      )}

      {/* Big centre play before the first frame and whenever paused. */}
      {!playing && !waiting && !failed && (
        <button
          type="button"
          aria-label="Play video"
          onClick={() => togglePlay()}
          className="absolute left-1/2 top-1/2 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 ring-1 ring-white/25 backdrop-blur transition hover:scale-105 hover:bg-gold hover:text-bg sm:h-24 sm:w-24"
        >
          <Play className="ml-1 h-9 w-9 fill-current sm:h-11 sm:w-11" />
        </button>
      )}

      {/* Top bar. */}
      <div className={`pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/85 via-black/40 to-transparent px-3 pb-10 pt-3 transition-opacity duration-300 sm:px-6 sm:pt-5 ${visible ? "opacity-100" : "opacity-0"}`}>
        <div className="pointer-events-auto flex items-center gap-3 pr-8">
          {onBack && (
            <button type="button" onClick={onBack} aria-label="Back" className="rounded-full p-1.5 hover:bg-white/15">
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <div className="min-w-0">
            {title && <p className="truncate font-syne text-sm font-semibold sm:text-base">{title}</p>}
            {subtitle && <p className="truncate font-noto text-xs text-white/70 sm:text-sm">{subtitle}</p>}
          </div>
        </div>
      </div>

      {resumedFrom !== null && (
        <div className="absolute left-3 top-16 flex items-center gap-2 rounded-full bg-black/75 px-3 py-1.5 font-noto text-xs ring-1 ring-white/15 backdrop-blur sm:left-6 sm:top-20">
          Resumed from {clock(resumedFrom)}
          <button type="button" className="font-semibold text-gold hover:underline" onClick={() => { seek(0); setResumedFrom(null); }}>Start over</button>
        </div>
      )}

      {/* Skip intro (Crunchyroll-style, bottom right, above the bar). */}
      {introActive && intro && (
        <button
          type="button"
          onClick={() => seek(intro.end)}
          className="absolute bottom-24 right-3 rounded-md border border-white/60 bg-black/60 px-4 py-2 font-syne text-sm font-semibold backdrop-blur transition hover:bg-white hover:text-black sm:bottom-28 sm:right-6"
        >
          Skip intro
        </button>
      )}

      {/* Up next. */}
      {nextVisible && next && (
        <div className="absolute bottom-24 right-3 w-64 overflow-hidden rounded-xl bg-black/80 ring-1 ring-white/20 backdrop-blur sm:bottom-28 sm:right-6 sm:w-72" data-testid="up-next">
          <button type="button" onClick={next.go} className="relative block aspect-video w-full overflow-hidden bg-bg3 text-left">
            {next.thumbnail && <img src={next.thumbnail} alt="" draggable={false} className="h-full w-full object-cover" />}
            <span className="absolute inset-0 flex items-center justify-center bg-black/35">
              <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-gold text-bg">
                <Play className="ml-0.5 h-5 w-5 fill-current" />
                {shownCountdown !== null && (
                  <svg className="absolute -inset-1 h-14 w-14 -rotate-90" viewBox="0 0 56 56" aria-hidden>
                    <circle cx="28" cy="28" r="26" fill="none" stroke="white" strokeOpacity=".25" strokeWidth="3" />
                    <circle cx="28" cy="28" r="26" fill="none" stroke="white" strokeWidth="3" strokeDasharray={163.4}
                      strokeDashoffset={163.4 * (shownCountdown / NEXT_COUNTDOWN)} style={{ transition: "stroke-dashoffset 1s linear" }} />
                  </svg>
                )}
              </span>
            </span>
          </button>
          <div className="flex items-start justify-between gap-2 p-3">
            <div className="min-w-0">
              <p className="font-noto text-[11px] uppercase tracking-wider text-gold">{shownCountdown !== null ? `Up next in ${Math.max(0, shownCountdown)}` : "Up next"}</p>
              <p className="truncate font-syne text-sm font-semibold">{next.label}</p>
              <p className="truncate font-noto text-xs text-white/70">{next.title}</p>
            </div>
            <button type="button" onClick={() => setNextDismissed(true)} className="shrink-0 rounded-md px-2 py-1 font-noto text-xs text-white/70 hover:bg-white/15">Cancel</button>
          </div>
        </div>
      )}

      {/* Bottom controls. */}
      <div className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/60 to-transparent px-3 pb-2 pt-16 transition-opacity duration-300 sm:px-6 sm:pb-4 ${visible ? "opacity-100" : "opacity-0"}`}>
        {/* Scrubber */}
        <div
          ref={barRef}
          role="slider"
          tabIndex={-1}
          aria-label="Seek video"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(current)}
          aria-valuetext={`${clock(current)} of ${clock(duration)}`}
          onPointerDown={onBarDown}
          onPointerMove={onBarMove}
          onPointerUp={onBarUp}
          onPointerLeave={() => { if (!scrubbing) setHover(null); }}
          className="group/bar pointer-events-auto relative flex h-5 cursor-pointer touch-none items-center"
        >
          <div className={`relative w-full rounded-full bg-white/25 transition-[height] ${scrubbing || hover ? "h-1.5" : "h-1"}`}>
            <div className="absolute inset-y-0 left-0 rounded-full bg-white/35" style={{ width: `${pct(buffered)}%` }} />
            {intro && duration > 0 && (
              <div className="absolute inset-y-0 bg-white/20" style={{ left: `${pct(intro.start)}%`, width: `${pct(intro.end - intro.start)}%` }} title="Intro" />
            )}
            <div className="absolute inset-y-0 left-0 rounded-full bg-gold" style={{ width: `${pct(current)}%` }} />
            <div
              className={`absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gold shadow ring-2 ring-black/30 transition-transform ${scrubbing || hover ? "scale-100" : "scale-0 group-hover:scale-100"}`}
              style={{ left: `${pct(current)}%` }}
            />
          </div>
          {hover && duration > 0 && (
            <div
              className="pointer-events-none absolute bottom-6 flex -translate-x-1/2 flex-col items-center gap-1"
              style={{ left: hover.x }}
            >
              {preview && <img src={preview} alt="" draggable={false} className="h-[72px] w-32 rounded-md object-cover ring-2 ring-white/80 sm:h-[90px] sm:w-40" />}
              <span className="rounded bg-black/85 px-1.5 py-0.5 font-noto text-[11px] tabular-nums">{clock(hover.t)}</span>
            </div>
          )}
        </div>

        <div className="pointer-events-auto mt-1 flex items-center gap-1 sm:gap-2">
          <button type="button" aria-label={playing ? "Pause" : "Play"} onClick={togglePlay} className="rounded-md p-2 hover:bg-white/15">
            {playing ? <Pause className="h-5 w-5 fill-current" /> : <Play className="h-5 w-5 fill-current" />}
          </button>
          <button type="button" aria-label="Back 10 seconds" onClick={() => seekBy(-10)} className="rounded-md p-2 hover:bg-white/15"><RotateCcw className="h-5 w-5" /></button>
          <button type="button" aria-label="Forward 10 seconds" onClick={() => seekBy(10)} className="rounded-md p-2 hover:bg-white/15"><RotateCw className="h-5 w-5" /></button>
          {next && (
            <button type="button" aria-label="Next episode" title={`Next: ${next.label}`} onClick={next.go} className="rounded-md p-2 hover:bg-white/15"><SkipForward className="h-5 w-5" /></button>
          )}
          <div className="group/vol flex items-center">
            <button type="button" aria-label={muted || volume === 0 ? "Unmute" : "Mute"} onClick={toggleMute} className="rounded-md p-2 hover:bg-white/15">
              <VolumeIcon className="h-5 w-5" />
            </button>
            <span className="hidden w-0 overflow-hidden transition-all duration-200 focus-within:w-24 group-hover/vol:w-24 sm:block">
              <input
                type="range" min={0} max={1} step={0.05} aria-label="Volume" value={muted ? 0 : volume}
                onChange={(e) => setAudio(Number(e.target.value))}
                className="mx-1 w-20 cursor-pointer align-middle accent-[#d4a843]"
              />
            </span>
          </div>
          <span className="ml-1 font-noto text-xs tabular-nums text-white/85">{clock(current)} <span className="text-white/45">/ {clock(duration)}</span></span>
          <span className="flex-1" />
          {subtitles.length > 0 && (
            <button type="button" aria-label="Subtitles" aria-pressed={subLang !== "off"} onClick={() => setPanel(panel === "subtitles" ? null : "subtitles")}
              className={`rounded-md p-2 hover:bg-white/15 ${subLang !== "off" ? "text-gold" : ""}`}>
              <Captions className="h-5 w-5" />
            </button>
          )}
          <div className="relative">
            <button type="button" aria-label="Settings" aria-expanded={!!panel} onClick={() => setPanel(panel ? null : "main")} className="rounded-md p-2 hover:bg-white/15">
              <Settings className={`h-5 w-5 transition-transform ${panel ? "rotate-45" : ""}`} />
            </button>
            {panel && (
              <div role="menu" className="absolute bottom-full right-0 mb-3 w-64 overflow-hidden rounded-xl bg-[#141312]/95 py-1 shadow-2xl ring-1 ring-white/15 backdrop-blur" onPointerUp={(e) => e.stopPropagation()}>
                {panel === "main" && <>
                  <MenuRow label="Quality" value={qualityLabel} onClick={() => setPanel("quality")} />
                  <MenuRow label="Playback speed" value={speed === 1 ? "Normal" : `${speed}×`} onClick={() => setPanel("speed")} />
                  {subtitles.length > 0 && <MenuRow label="Subtitles" value={subLabel} onClick={() => setPanel("subtitles")} />}
                  <button type="button" role="menuitemcheckbox" aria-checked={autoplayNext} onClick={toggleAutoplay}
                    className="flex w-full items-center justify-between px-4 py-2.5 text-left font-noto text-sm hover:bg-white/10">
                    Autoplay next
                    <span className={`relative h-5 w-9 rounded-full transition ${autoplayNext ? "bg-gold" : "bg-white/25"}`}>
                      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${autoplayNext ? "left-[18px]" : "left-0.5"}`} />
                    </span>
                  </button>
                </>}
                {panel === "quality" && <>
                  <MenuBack label="Quality" onClick={() => setPanel("main")} />
                  <Choice selected={level === -1} onClick={() => chooseLevel(-1)}>Auto{source === "hls" && level === -1 && autoLevel >= 0 ? ` (${levels.find((l) => l.index === autoLevel)?.height ?? ""}p)` : ""}</Choice>
                  {source === "hls" ? levels.map((l) => (
                    <Choice key={l.index} selected={level === l.index} onClick={() => chooseLevel(l.index)}>
                      {l.height}p{l.height >= 1080 ? <span className="ml-2 rounded bg-gold/20 px-1 text-[10px] font-bold text-gold">HD</span> : null}
                    </Choice>
                  )) : (
                    <p className="px-4 pb-2 font-noto text-xs text-white/55">This video plays at its best size for your screen.</p>
                  )}
                </>}
                {panel === "speed" && <>
                  <MenuBack label="Playback speed" onClick={() => setPanel("main")} />
                  {SPEEDS.map((value) => (
                    <Choice key={value} selected={speed === value} onClick={() => chooseSpeed(value)}>{value === 1 ? "Normal" : `${value}×`}</Choice>
                  ))}
                </>}
                {panel === "subtitles" && <>
                  <MenuBack label="Subtitles" onClick={() => setPanel("main")} />
                  <Choice selected={subLang === "off"} onClick={() => chooseSubtitles("off")}>Off</Choice>
                  {subtitles.map((s) => (
                    <Choice key={s.lang} selected={subLang === s.lang} onClick={() => chooseSubtitles(s.lang)}>{s.label}</Choice>
                  ))}
                </>}
              </div>
            )}
          </div>
          <button type="button" aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={() => void toggleFullscreen()} className="rounded-md p-2 hover:bg-white/15">
            {fullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
          </button>
        </div>
      </div>
    </div>
  );
}

function MenuRow({ label, value, onClick }: { label: string; value: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left font-noto text-sm hover:bg-white/10">
      <span>{label}</span>
      <span className="flex items-center gap-1 text-white/60">{value}<ChevronRight className="h-4 w-4" /></span>
    </button>
  );
}
function MenuBack({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="mb-1 flex w-full items-center gap-2 border-b border-white/10 px-3 py-2.5 text-left font-syne text-sm font-semibold hover:bg-white/10">
      <ChevronLeft className="h-4 w-4" />{label}
    </button>
  );
}
function Choice({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={selected} onClick={onClick} className="flex w-full items-center gap-2 px-4 py-2 text-left font-noto text-sm hover:bg-white/10">
      <Check className={`h-4 w-4 ${selected ? "text-gold" : "invisible"}`} />{children}
    </button>
  );
}

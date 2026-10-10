"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize, Minimize, Pause, Play, RotateCcw, RotateCw, Settings2, Volume2, VolumeX } from "lucide-react";

interface CinematicPlayerProps {
  src: string;
  poster?: string;
  title?: string;
  onPlay?: () => void;
  onTimeUpdate?: (seconds: number) => void;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  const minutes = Math.floor(s / 60);
  return `${minutes}:${String(s % 60).padStart(2, "0")}`;
}

/** Fully custom player controls. Browser native controls and native context media
 * actions are never exposed by this component; this is NOT copy protection/DRM.
 */
export default function CinematicPlayer({ src, poster, title, onPlay, onTimeUpdate }: CinematicPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [lastVolume, setLastVolume] = useState(1);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const onPlayRef = useRef(onPlay);
  const onTimeRef = useRef(onTimeUpdate);
  useEffect(() => { onPlayRef.current = onPlay; onTimeRef.current = onTimeUpdate; }, [onPlay, onTimeUpdate]);

  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener("fullscreenchange", update);
    return () => { document.removeEventListener("fullscreenchange", update); if (hideTimer.current) clearTimeout(hideTimer.current); };
  }, []);

  function reveal() {
    setShowControls(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (videoRef.current && !videoRef.current.paused) {
      hideTimer.current = setTimeout(() => { setShowControls(false); setSpeedOpen(false); }, 3000);
    }
  }
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => setPlaying(false)); else v.pause();
  }, []);

  function seek(seconds: number) {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration, seconds));
    setCurrent(v.currentTime);
    reveal();
  }
  function setAudio(next: number) {
    const v = videoRef.current;
    if (!v) return;
    const normalized = Math.max(0, Math.min(1, next));
    v.volume = normalized;
    v.muted = normalized === 0;
    setMuted(v.muted); setVolume(normalized);
    if (normalized > 0) setLastVolume(normalized);
    reveal();
  }
  function toggleMute() {
    const v = videoRef.current;
    if (!v) return;
    if (v.muted || v.volume === 0) setAudio(lastVolume || 1);
    else setAudio(0);
  }
  async function toggleFullscreen() {
    const shell = shellRef.current;
    const v = videoRef.current;
    if (!shell) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (shell.requestFullscreen) await shell.requestFullscreen();
      else (v as HTMLVideoElement & { webkitEnterFullscreen?: () => void } | null)?.webkitEnterFullscreen?.();
    } catch { /* Unsupported on this device; inline player remains usable. */ }
    reveal();
  }
  function handleKeys(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest("input, select, textarea, button")) return;
    if ([" ", "k", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "m", "f"].includes(event.key)) {
      event.preventDefault();
      if (event.key === " " || event.key.toLowerCase() === "k") togglePlay();
      else if (event.key === "ArrowLeft") seek(current - 10);
      else if (event.key === "ArrowRight") seek(current + 10);
      else if (event.key === "ArrowUp") setAudio(volume + 0.1);
      else if (event.key === "ArrowDown") setAudio(volume - 0.1);
      else if (event.key.toLowerCase() === "m") toggleMute();
      else if (event.key.toLowerCase() === "f") void toggleFullscreen();
      reveal();
    }
  }
  const percent = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;
  const bufferPercent = duration > 0 ? Math.min(100, buffered / duration * 100) : 0;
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
      onMouseLeave={() => { if (playing && !speedOpen) setShowControls(false); }}
      onTouchStart={reveal}
      onContextMenu={(event) => event.preventDefault()}
      className="group relative aspect-video w-full overflow-hidden rounded-2xl bg-black text-white outline-none focus-visible:ring-2 focus-visible:ring-gold"
    >
      <video
        ref={videoRef}
        key={src}
        src={src}
        poster={poster}
        playsInline
        preload="metadata"
        disablePictureInPicture
        disableRemotePlayback
        controlsList="nodownload noplaybackrate noremoteplayback"
        onPlay={() => { setPlaying(true); reveal(); onPlayRef.current?.(); }}
        onPause={() => { setPlaying(false); setShowControls(true); if (hideTimer.current) clearTimeout(hideTimer.current); }}
        onEnded={() => { setPlaying(false); setShowControls(true); }}
        onLoadedMetadata={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
        onDurationChange={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
        onTimeUpdate={(event) => {
          const video = event.currentTarget;
          setCurrent(video.currentTime);
          if (video.buffered.length) setBuffered(video.buffered.end(video.buffered.length - 1));
          onTimeRef.current?.(video.currentTime);
        }}
        onVolumeChange={(event) => { setMuted(event.currentTarget.muted); setVolume(event.currentTarget.muted ? 0 : event.currentTarget.volume); }}
        className="h-full w-full select-none object-contain"
      />
      <button
        type="button"
        aria-label={playing ? "Pause video" : "Play video"}
        onClick={() => { togglePlay(); reveal(); }}
        className={`absolute inset-0 flex items-center justify-center transition-opacity ${showControls || !playing ? "opacity-100" : "opacity-0"}`}
      >
        {!playing && <span className="rounded-full border border-white/30 bg-black/60 p-5 backdrop-blur"><Play className="h-9 w-9 fill-white" /></span>}
      </button>
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-3 pb-3 pt-12 transition-opacity sm:px-5 ${showControls || !playing ? "opacity-100" : "opacity-0"}`}
      >
        {title && <p className="mb-2 truncate font-syne text-xs text-white/90 sm:text-sm">{title}</p>}
        <div className="pointer-events-auto relative flex items-center gap-2">
          <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/20">
            <div className="h-full rounded-full bg-white/30" style={{ width: `${bufferPercent}%` }} />
          </div>
          <input type="range" min={0} max={duration || 1} step={0.1} value={Math.min(current, duration || 1)}
            aria-label="Seek video" onChange={(e) => seek(Number(e.target.value))}
            className="relative z-10 w-full cursor-pointer accent-[#d4a843]" />
        </div>
        <div className="pointer-events-auto mt-1 flex flex-wrap items-center gap-2 sm:gap-3">
          <button type="button" aria-label={playing ? "Pause" : "Play"} onClick={togglePlay} className="rounded-md p-1.5 hover:bg-white/20">
            {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
          </button>
          <button type="button" aria-label="Back 10 seconds" onClick={() => seek(current - 10)} className="rounded-md p-1.5 hover:bg-white/20"><RotateCcw className="h-4 w-4" /></button>
          <button type="button" aria-label="Forward 10 seconds" onClick={() => seek(current + 10)} className="rounded-md p-1.5 hover:bg-white/20"><RotateCw className="h-4 w-4" /></button>
          <span className="font-noto text-[11px] tabular-nums text-white/85">{clock(current)} / {clock(duration)}</span>
          <span className="flex-1" />
          <button type="button" aria-label={muted || volume === 0 ? "Unmute" : "Mute"} onClick={toggleMute}
            className="rounded-md p-1.5 hover:bg-white/20">{muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}</button>
          <input type="range" min={0} max={1} step={0.05} aria-label="Volume" value={volume}
            onChange={e => setAudio(Number(e.target.value))} className="hidden w-16 cursor-pointer accent-[#d4a843] sm:block" />
          <div className="relative">
            <button type="button" aria-label="Playback speed" aria-expanded={speedOpen} onClick={() => { setSpeedOpen(!speedOpen); reveal(); }}
              className="flex items-center gap-1 rounded-md p-1.5 text-xs hover:bg-white/20"><Settings2 className="h-4 w-4" />{speed}×</button>
            {speedOpen && <div role="menu" aria-label="Playback speed" className="absolute bottom-full right-0 mb-2 min-w-24 rounded-xl border border-white/20 bg-[#161514] p-1 shadow-xl">
              {SPEEDS.map(value => <button key={value} type="button" role="menuitemradio" aria-checked={speed === value}
                onClick={() => { if (videoRef.current) videoRef.current.playbackRate = value; setSpeed(value); setSpeedOpen(false); reveal(); }}
                className={`block w-full rounded-md px-3 py-1.5 text-left font-noto text-xs hover:bg-white/20 ${speed === value ? "text-[#d4a843]" : "text-white"}`}>{value}×</button>)}
            </div>}
          </div>
          <button type="button" aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={() => void toggleFullscreen()}
            className="rounded-md p-1.5 hover:bg-white/20">{fullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}</button>
        </div>
      </div>
    </div>
  );
}

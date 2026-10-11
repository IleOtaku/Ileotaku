"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Download, Maximize2, Pause, Play, Volume2, VolumeX } from "lucide-react";
import MentionText from "@/components/ui/MentionText";
import { getVideoThumbnail } from "@/lib/cloudinary";
import { cn } from "@/lib/utils";
import { downloadMediaDirect } from "@/lib/videoDownload";
import { formatDuration } from "@/lib/voiceRecorder";

export interface DMVideoMessageProps {
  url: string;
  /** Poster frame; derived from a Cloudinary url when not given. */
  posterUrl?: string;
  /** Length in seconds, when known (saved with the message). */
  duration?: number;
  width?: number;
  height?: number;
  caption?: string;
  isOwn: boolean;
  /** False for view-controlled media — hides the Download control and blocks the native
   * right-click "Save video as" menu. Defaults to true. */
  allowDownload?: boolean;
}

const CARD_WIDTH = 280;
const CONTROLS_HIDE_MS = 2500;

/** A video in a chat bubble with OUR controls — the browser's default ones never appear (`controls` is
 * never set, and picture-in-picture / native download menus are switched off too).
 * - Paused: poster frame, big play button, duration badge top-right.
 * - Tap the video: play / pause. While it plays the controls fade out after 2.5s and return on tap or
 *   mouse-move. Muted by default (browsers only allow silent autoplay) with an unmute button.
 * - Controls: play/pause, mute, current / total time, a scrubbable seek bar, fullscreen, and Download.
 *   Download is ALWAYS the plain original — private conversations are never watermarked. */
export function DMVideoMessage({ url, posterUrl, duration, width, height, caption, isOwn, allowDownload = true }: DMVideoMessageProps) {
  const tChat = useTranslations("chat");
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [buffered, setBuffered] = useState(0);
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(duration ?? 0);
  const [showControls, setShowControls] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  const derivedPoster = posterUrl ?? getVideoThumbnail(url);
  const poster = !posterFailed && derivedPoster !== url ? derivedPoster : undefined;
  // Beta feedback: "The dm video viewport should frame the video properly in it. Right now it's
  // cropping." The box takes the clip's OWN shape — the stored size if the message has one, otherwise
  // whatever the browser reports once metadata loads (older messages and camera clips carry none, so
  // they used to be forced into 16:9 and cropped) — and the video is letterboxed (object-contain)
  // inside it, so nothing is ever cut off even when the shape had to be clamped (never taller than
  // ~470px at 280 wide, never wider than 2:1).
  const [naturalRatio, setNaturalRatio] = useState<number | null>(null);
  const ratio = Math.min(2, Math.max(0.6, naturalRatio ?? (width && height ? width / height : 16 / 9)));
  const progress = total > 0 ? (current / total) * 100 : 0;

  useEffect(() => setTotal(duration ?? 0), [duration]);
  useEffect(() => () => void (controlsTimer.current && clearTimeout(controlsTimer.current)), []);

  function showControlsTemporarily() {
    setShowControls(true);
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    controlsTimer.current = setTimeout(() => setShowControls(false), CONTROLS_HIDE_MS);
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => setPlaying(false));
    else v.pause();
    showControlsTemporarily();
  }

  function seekTo(seconds: number) {
    const v = videoRef.current;
    if (!v || !Number.isFinite(seconds) || !total) return;
    v.currentTime = Math.max(0, Math.min(total, seconds));
    setCurrent(v.currentTime);
    showControlsTemporarily();
  }

  function changeSpeed(next: number) {
    setSpeed(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
    showControlsTemporarily();
  }

  function fullscreen(e: React.MouseEvent) {
    e.stopPropagation();
    const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!v) return;
    if (v.requestFullscreen) v.requestFullscreen().catch(() => {});
    else v.webkitEnterFullscreen?.();
  }

  const controlsVisible = showControls || !playing;

  return (
    <div
      className={cn("group/video relative mb-1 overflow-hidden rounded-[22px] border border-white/10 bg-[#080909] shadow-[0_15px_35px_rgba(0,0,0,.25)]", isOwn ? "rounded-tr-sm" : "rounded-tl-sm")}
      style={{ width: CARD_WIDTH, maxWidth: "100%" }}
      onMouseMove={showControlsTemporarily}
      data-testid="dm-video-card"
    >
      <div className="relative cursor-pointer" style={{ aspectRatio: ratio }} onClick={togglePlay}>
        {/* No `controls`, ever. The #t fragment makes iOS paint the first frame when there's no poster. */}
        <video
          ref={videoRef}
          src={`${url}#t=0.1`}
          poster={poster}
          controls={false}
          disablePictureInPicture
          disableRemotePlayback
          controlsList="nodownload noplaybackrate noremoteplayback"
          playsInline
          preload="metadata"
          muted={muted}
          onContextMenu={(e) => { if (!allowDownload) e.preventDefault(); }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setShowControls(true);
          }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (Number.isFinite(v.duration)) setTotal(v.duration);
            if (v.videoWidth > 0 && v.videoHeight > 0) setNaturalRatio(v.videoWidth / v.videoHeight);
          }}
          onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
          onProgress={e => {
            const v = e.currentTarget;
            if (v.buffered.length && v.duration > 0)
              setBuffered((v.buffered.end(v.buffered.length - 1) / v.duration) * 100);
          }}
          onVolumeChange={e => {
            setMuted(e.currentTarget.muted);
          }}
          onRateChange={e => setSpeed(e.currentTarget.playbackRate)}
          onError={() => setPosterFailed(true)}
          className="absolute inset-0 h-full w-full bg-black object-contain"
          data-testid="dm-video"
        />

        {!playing && (
          <button type="button" onClick={(e) => { e.stopPropagation(); togglePlay(); }} aria-label="Play video" className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/50 backdrop-blur-sm">
              <Play className="ml-1 h-6 w-6 text-white" fill="white" />
            </span>
          </button>
        )}

        {(playing || total > 0) && (
          <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 font-mono text-xs text-white" data-testid="video-duration">
            {playing ? formatDuration(current) : formatDuration(total)}
          </span>
        )}

        <div
          className={cn(
            "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/75 to-transparent p-3 pt-12 transition-opacity duration-200",
            controlsVisible ? "opacity-100" : "pointer-events-none opacity-0"
          )}
          onClick={(e) => e.stopPropagation()}
          data-testid="dm-video-controls"
        >
          <div className="relative mb-2 flex items-center" onClick={e => e.stopPropagation()}>
            <input type="range" min={0} max={total || 1} step={0.1} value={Math.min(current, total || 1)}
              onChange={e => seekTo(Number(e.target.value))}
              aria-label={tChat("seek")} data-testid="dm-video-seek"
              className="relative z-10 h-2 w-full cursor-pointer accent-clay outline-none focus-visible:ring-2 focus-visible:ring-gold"
              style={{ background: `linear-gradient(to right, #c4622d 0%, #c4622d ${progress}%, rgba(255,255,255,.28) ${progress}%, rgba(255,255,255,.28) 100%)` }}
            />
            <span className="pointer-events-none absolute bottom-0 left-0 h-1 rounded-full bg-white/30" style={{ width: `${buffered}%` }} />
          </div>
          <div className="flex items-center justify-between text-white">
            <div className="flex items-center gap-2.5">
              <button type="button" onClick={(e) => { e.stopPropagation(); togglePlay(); }} aria-label={playing ? "Pause" : "Play"}>
                {playing ? <Pause className="h-4 w-4" fill="currentColor" /> : <Play className="h-4 w-4" fill="currentColor" />}
              </button>
              <button type="button" className="rounded-full p-1.5 transition-colors hover:bg-white/15" onClick={(e) => { e.stopPropagation(); setMuted((m) => !m); showControlsTemporarily(); }} aria-label={muted ? "Unmute" : "Mute"}>
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <span className="font-mono text-[10px] tabular-nums sm:text-xs">
                {formatDuration(current)} / {formatDuration(total)}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <select aria-label={tChat("videoSpeed")} value={speed} data-testid="dm-video-speed"
                onClick={e => e.stopPropagation()} onChange={e => changeSpeed(Number(e.target.value))}
                className="max-w-[62px] cursor-pointer rounded-md bg-black/40 px-1 py-1 font-mono text-[10px] text-white outline-none focus-visible:ring-2 focus-visible:ring-gold">
                {[0.5, 0.75, 1, 1.25, 1.5, 2].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
              </select>
              {allowDownload && (
                <button type="button" onClick={fullscreen} aria-label="Fullscreen" className="rounded-full p-1.5 transition-colors hover:bg-white/15">
                  <Maximize2 className="h-4 w-4" />
                </button>
              )}
              {allowDownload && (
                <button type="button" className="rounded-full p-1.5 transition-colors hover:bg-white/15" onClick={(e) => { e.stopPropagation(); void downloadMediaDirect(url, "video.mp4"); }} aria-label="Download video">
                  <Download className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {caption && !playing && (
        <div className="bg-black/30 px-3 py-2">
          <p className="whitespace-pre-wrap font-noto text-sm text-white" data-testid="dm-media-caption">
            <MentionText text={caption} />
          </p>
        </div>
      )}
    </div>
  );
}

export default DMVideoMessage;

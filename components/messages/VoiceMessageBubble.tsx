"use client";

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Loader2, Mic, Pause, Play } from "lucide-react";
import { formatDuration, seededWaveform } from "@/lib/voiceRecorder";
import { cycleVoiceRate, seekVoice, toggleVoice, useVoicePlayed, useVoicePlayer, type VoiceTrack } from "@/lib/voicePlayback";

export interface VoiceMessageBubbleProps {
  url: string;
  /** Total length in seconds, as measured when it was recorded. */
  duration: number;
  isOwn: boolean;
  /** Loudness bars (12..100) saved with the message; older voice notes fall back to a seeded pattern. */
  waveform?: number[];
  /** The sender's custom bubble color (hex). When set, the play button and waveform are drawn from it. */
  accentColor?: string;
  /** Stable id (the message id) — drives "played" state and auto-play of the next note. */
  id?: string;
  /** Who sent it, for the now-playing bar. */
  label?: string;
}

/** A voice message: [▶] [waveform you can drag along] [0:42] [1.5×].
 *
 * Plays through the app-wide voice player (lib/voicePlayback.ts): one note at a time, one speed
 * setting for all, and the next voice note in the thread starts by itself. A note from someone else
 * that you haven't played yet shows a dot and a gold mic until you play it. */
export default function VoiceMessageBubble({ url, duration, isOwn, waveform, accentColor, id, label }: VoiceMessageBubbleProps) {
  const trackId = id ?? url;
  const track: VoiceTrack = { id: trackId, url, duration, label };
  const isCurrent = useVoicePlayer((s) => s.current?.id === trackId);
  const playing = useVoicePlayer((s) => s.current?.id === trackId && s.playing);
  const loading = useVoicePlayer((s) => s.current?.id === trackId && s.loading);
  const position = useVoicePlayer((s) => (s.current?.id === trackId ? s.position : 0));
  const rate = useVoicePlayer((s) => s.rate);
  const played = useVoicePlayed(trackId);
  const [scrub, setScrub] = useState<number | null>(null);
  const barsRef = useRef<HTMLDivElement | null>(null);

  const bars = waveform && waveform.length > 0 ? waveform : seededWaveform(url.length * 977 + duration, 36);
  const total = duration > 0 ? duration : position;
  const shown = scrub !== null ? scrub * total : position;
  const progress = total > 0 ? Math.min(1, shown / total) : 0;

  // Drag along the waveform to scrub (touch or mouse); release seeks there.
  const fraction = (clientX: number) => {
    const rect = barsRef.current?.getBoundingClientRect();
    return rect ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
  };
  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!total) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrub(fraction(e.clientX));
  }
  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (scrub === null) return;
    setScrub(fraction(e.clientX));
  }
  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (scrub === null) return;
    const f = fraction(e.clientX);
    setScrub(null);
    seekVoice(track, f * total);
  }

  // With a custom bubble color the control is drawn from it: the play disc is the bubble's text
  // color with the glyph cut out in the bubble color, so the picked color IS the voice-note icon.
  const custom = !!accentColor;
  const barColor = custom ? "bg-current opacity-35" : isOwn ? "bg-ivory/35" : "bg-muted2";
  const activeColor = custom ? "bg-current" : isOwn ? "bg-ivory" : "bg-clay";
  const fresh = !isOwn && !played;

  return (
    <div
      className="flex min-w-[220px] items-center gap-2.5 py-0.5"
      data-voice-id={trackId}
      data-voice-url={url}
      data-voice-duration={duration}
      data-voice-label={label}
      data-testid="voice-bubble"
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          toggleVoice(track);
        }}
        aria-label={playing ? "Pause voice message" : "Play voice message"}
        data-testid="voice-play"
        style={custom ? { background: "currentColor" } : undefined}
        className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-90 ${
          custom ? "" : isOwn ? "bg-ivory/20" : "bg-clay text-ivory"
        }`}
      >
        <span style={custom ? { color: accentColor } : undefined} className="flex">
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : playing ? (
            <Pause className="h-4 w-4" fill="currentColor" />
          ) : (
            <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
          )}
        </span>
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1 pr-1">
        <div
          ref={barsRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => setScrub(null)}
          className="relative flex h-7 cursor-pointer touch-none items-center gap-[2px] overflow-hidden"
          role="slider"
          aria-label="Voice message position"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(shown)}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") seekVoice(track, shown + 5);
            if (e.key === "ArrowLeft") seekVoice(track, shown - 5);
            if (e.key === " " || e.key === "Enter") {
              e.preventDefault();
              toggleVoice(track);
            }
          }}
        >
          {bars.map((h, i) => {
            const isActive = i / bars.length < progress;
            return (
              <span
                key={i}
                className={`min-w-[2px] max-w-[3px] flex-1 rounded-full transition-colors duration-100 ${isActive ? activeColor : barColor}`}
                style={{ height: `${h}%` }}
              />
            );
          })}
          {(isCurrent || scrub !== null) && (
            <span
              className={`pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full shadow ${custom ? "bg-current" : isOwn ? "bg-ivory" : "bg-clay"}`}
              style={{ left: `${progress * 100}%` }}
            />
          )}
        </div>
        <span className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums opacity-80" data-testid="voice-time">
          {fresh && <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-label="Not played yet" />}
          {formatDuration(isCurrent || scrub !== null ? shown : duration)}
          {!isCurrent && (
            <Mic className={`h-3 w-3 ${fresh ? "text-gold" : "opacity-60"}`} aria-hidden />
          )}
        </span>
      </div>
      {isCurrent && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            cycleVoiceRate();
          }}
          aria-label={`Playback speed ${rate}×`}
          data-testid="voice-rate"
          className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${isOwn || custom ? "bg-black/20" : "bg-white/10"}`}
        >
          {rate}×
        </button>
      )}
    </div>
  );
}

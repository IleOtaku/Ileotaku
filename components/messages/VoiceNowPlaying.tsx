"use client";

import { Pause, Play, X } from "lucide-react";
import { formatDuration } from "@/lib/voiceRecorder";
import { cycleVoiceRate, stopVoice, toggleVoice, useVoicePlayer } from "@/lib/voicePlayback";

/** Telegram-style bar pinned to the top of the thread while a voice note plays, so it can be paused,
 * sped up or stopped from anywhere in the conversation. Tap the name to jump to the note. */
export default function VoiceNowPlaying({ labelFor, onJump }: { labelFor: (id: string) => string | null; onJump: (id: string) => void }) {
  const current = useVoicePlayer((s) => s.current);
  const playing = useVoicePlayer((s) => s.playing);
  const position = useVoicePlayer((s) => s.position);
  const rate = useVoicePlayer((s) => s.rate);
  const label = current ? labelFor(current.id) : null;
  if (!current || label === null) return null;
  const progress = current.duration > 0 ? Math.min(1, position / current.duration) : 0;

  return (
    <div
      data-testid="voice-now-playing"
      className="absolute inset-x-2 top-2 z-30 overflow-hidden rounded-2xl border border-white/10 bg-bg2/90 shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur-xl animate-[dm-in_200ms_ease-out]"
    >
      <div className="flex items-center gap-3 px-3 py-2">
        <button
          type="button"
          onClick={() => toggleVoice(current)}
          aria-label={playing ? "Pause" : "Play"}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-clay text-ivory"
        >
          {playing ? <Pause className="h-3.5 w-3.5" fill="currentColor" /> : <Play className="ml-0.5 h-3.5 w-3.5" fill="currentColor" />}
        </button>
        <button type="button" onClick={() => onJump(current.id)} className="min-w-0 flex-1 text-left">
          <p className="truncate font-noto text-sm font-semibold text-text">{label}</p>
          <p className="font-mono text-[11px] tabular-nums text-muted">
            {formatDuration(position)} / {formatDuration(current.duration)}
          </p>
        </button>
        <button type="button" onClick={cycleVoiceRate} aria-label={`Playback speed ${rate}×`} className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 font-mono text-xs font-bold text-text">
          {rate}×
        </button>
        <button type="button" onClick={stopVoice} aria-label="Stop" className="shrink-0 rounded-full p-1.5 text-muted hover:text-text">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="h-0.5 bg-white/5">
        <div className="h-full bg-clay" style={{ width: `${progress * 100}%` }} />
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Scissors } from "lucide-react";

/** Non-destructive soundtrack trim stored in post metadata. Its audio element is for preview
 * only; the Feed player uses the exact same start/end positions when playing the post. */
export default function SoundClipEditor({
  src, start, end, onChange, maxLength = 60,
}: {
  src: string;
  start: number;
  end?: number;
  onChange: (start: number, end: number) => void;
  maxLength?: number;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const [duration, setDuration] = useState(0);
  const [previewing, setPreviewing] = useState(false);
  const max = Math.min(duration || 60, 600);
  const upper = Math.max(1, end ?? Math.min(max, start + Math.min(maxLength, 30)));
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    audio.pause();
    setPreviewing(false);
  }, [src]);
  function toggle() {
    const audio = ref.current;
    if (!audio) return;
    if (!audio.paused) { audio.pause(); setPreviewing(false); return; }
    audio.currentTime = start;
    void audio.play().then(() => setPreviewing(true)).catch(() => setPreviewing(false));
  }
  return (
    <div className="mt-2 w-full rounded-xl border border-gold/25 bg-bg3 p-3" data-testid="feed-sound-trim">
      <audio ref={ref} src={src} preload="metadata" onLoadedMetadata={e => {
        const d = e.currentTarget.duration;
        if (Number.isFinite(d) && d > 0) {
          setDuration(d);
          if (end === undefined) onChange(Math.min(start, Math.max(0, d - 1)), Math.min(d, start + maxLength));
        }
      }} onTimeUpdate={e => {
        if (e.currentTarget.currentTime >= upper - 0.05) {
          e.currentTarget.pause();
          setPreviewing(false);
        }
      }} onEnded={() => setPreviewing(false)} />
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-syne text-xs text-gold"><Scissors className="h-3.5 w-3.5"/> Trim soundtrack</span>
        <button type="button" onClick={toggle} className="inline-flex items-center gap-1 rounded-full bg-gold/15 px-2.5 py-1 text-xs text-gold" aria-label={previewing ? "Pause trimmed sound" : "Preview trimmed sound"}>
          {previewing ? <Pause className="h-3.5 w-3.5"/> : <Play className="h-3.5 w-3.5"/>} Preview
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="font-noto text-[11px] text-muted">Start {start.toFixed(1)}s
          <input aria-label="Sound clip start" type="range" className="mt-1 w-full accent-clay" min={0} max={Math.max(0, max - 1)} step={0.5}
            value={start} onChange={e => { const next = Number(e.target.value); onChange(next, Math.min(max, next + Math.min(maxLength, Math.max(1, upper - start)))); }} />
        </label>
        <label className="font-noto text-[11px] text-muted">End {upper.toFixed(1)}s
          <input aria-label="Sound clip end" type="range" className="mt-1 w-full accent-clay" min={Math.min(max, start + 1)} max={Math.min(max, start + maxLength)} step={0.5}
            value={Math.min(upper, max)} onChange={e => onChange(start, Number(e.target.value))} />
        </label>
      </div>
      <p className="mt-1 font-noto text-[10px] text-muted">Playback loops within this segment (up to {maxLength}s). Original audio is preserved.</p>
    </div>
  );
}

"use client";

import { useRef, useState } from "react";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";

/** Missing Features sprint, Part 16 — series trailer player: no native browser controls (same
 * "our own controls, never the browser's" principle as components/messages/DMVideoMessage.tsx),
 * shown above the series description, auto-collapsed to a "▶ Watch Trailer" button until tapped. */
export default function SeriesTrailerPlayer({ url }: { url: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [expanded, setExpanded] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="flex items-center gap-2 rounded-full border border-clay/50 px-4 py-2 font-syne text-sm font-semibold text-clay2 hover:bg-clay/10"
      >
        <Play className="h-4 w-4" fill="currentColor" /> Watch Trailer
      </button>
    );
  }

  return (
    <div className="relative mb-4 overflow-hidden rounded-2xl bg-black">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video
        ref={videoRef}
        src={url}
        controls={false}
        disablePictureInPicture
        controlsList="nodownload noplaybackrate noremoteplayback"
        playsInline
        muted={muted}
        className="max-h-[420px] w-full cursor-pointer object-contain"
        onClick={togglePlay}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      {!playing && (
        <button type="button" onClick={togglePlay} aria-label="Play trailer" className="absolute inset-0 flex items-center justify-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/50 backdrop-blur-sm">
            <Play className="ml-1 h-7 w-7 text-white" fill="white" />
          </span>
        </button>
      )}
      <div className="absolute bottom-3 right-3 flex items-center gap-2">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            togglePlay();
          }}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white"
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMuted((m) => !m);
          }}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white"
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

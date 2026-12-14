"use client";
import { useCallback, useEffect, useState } from "react";
import type { AnimationEpisode, EpisodePlayback } from "@/lib/animationCatalog";
import { viewerHeaders } from "./useScreenCatalog";

export type PlaybackState =
  | { status: "loading" }
  | { status: "ready"; playback: EpisodePlayback }
  | { status: "locked"; price: number; signedIn: boolean }
  | { status: "error"; message: string };

/**
 * How to play an episode. Free episodes carry their stream; a protected (paid) episode is played
 * through a signed link from /api/animation/playback that expires after a few hours, so this asks
 * for a fresh one when the player reports the old one stopped working.
 */
export function useEpisodePlayback(seriesId: string, episode: AnimationEpisode | undefined): PlaybackState & { refresh: () => void } {
  const [state, setState] = useState<{ key: string; value: PlaybackState } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = episode ? `${seriesId}/${episode.id}/${episode.access ?? ""}/${attempt}` : "";
  const protectedEp = episode?.protected === true;

  useEffect(() => {
    if (!episode || !protectedEp) return;
    if (episode.access === "locked") return;
    let live = true;
    viewerHeaders()
      .then((headers) => fetch("/api/animation/playback", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ seriesId, episodeId: episode.id }),
      }))
      .then(async (r) => {
        const body = await r.json().catch(() => ({})) as { playback?: EpisodePlayback; price?: number; message?: string };
        if (!live) return;
        if (r.ok && body.playback) setState({ key, value: { status: "ready", playback: body.playback } });
        else if (r.status === 402 || r.status === 401) setState({ key, value: { status: "locked", price: body.price ?? episode.price ?? 0, signedIn: r.status === 402 } });
        else setState({ key, value: { status: "error", message: body.message || "This episode can't play right now." } });
      })
      .catch(() => { if (live) setState({ key, value: { status: "error", message: "This episode can't play right now." } }); });
    return () => { live = false; };
  }, [key, episode, protectedEp, seriesId]);

  const refresh = useCallback(() => setAttempt((n) => n + 1), []);

  if (!episode) return { status: "loading", refresh };
  if (episode.access === "locked") return { status: "locked", price: episode.price ?? 0, signedIn: true, refresh };
  if (!protectedEp) return episode.playback ? { status: "ready", playback: episode.playback, refresh } : { status: "error", message: "", refresh };
  return { ...(state?.key === key ? state.value : { status: "loading" as const }), refresh };
}

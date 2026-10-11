"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Headphones, ListMusic, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";
import { subscribeToNowPlaying } from "@/lib/nowPlaying";
import { connectSpotify } from "@/lib/spotify";
import type { NowPlaying } from "@/types";

type QueueTrack = { name: string; artist: string; cover: string; url: string };

/** Global discreet Spotify activity toast, attached once at the authenticated app shell.
 * No Spotify track audio is embedded; controls act only on the owner's Spotify Connect
 * devices through our authenticated, scope-checked server endpoint. */
export default function GlobalSpotifyPlayer() {
  const { user, profile } = useAuth();
  const [playing, setPlaying] = useState<NowPlaying | null>(null);
  const [shown, setShown] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [confirmUnpin, setConfirmUnpin] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [queue, setQueue] = useState<QueueTrack[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const previousTrack = useRef<string | null>(null);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid || !profile?.spotifyConnected || profile.showNowPlaying === false) return;
    return subscribeToNowPlaying(uid, current => {
      setPlaying(current);
      const key = current?.trackUrl || current?.trackName || "";
      if (previousTrack.current === null) {
        previousTrack.current = key || "idle";
        return;
      }
      if (key && key !== previousTrack.current && current?.isPlaying) {
        setShown(true);
        setExpanded(true);
        setConfirmUnpin(false);
      }
      previousTrack.current = key || "idle";
    });
  }, [uid, profile?.spotifyConnected, profile?.showNowPlaying]);

  useEffect(() => {
    if (!shown || pinned) return;
    const timeout = setTimeout(() => { setShown(false); setExpanded(false); }, 9000);
    return () => clearTimeout(timeout);
  }, [shown, pinned, playing?.trackUrl]);

  useEffect(() => {
    if (!shown || !expanded || !user) return;
    let active = true;
    async function load() {
      setQueueLoading(true);
      try {
        const token = await user!.getIdToken();
        const response = await fetch("/api/spotify/remote", {
          headers: { Authorization: "Bearer " + token },
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Queue unavailable");
        const result = await response.json() as { upcoming?: QueueTrack[] };
        if (active) setQueue(result.upcoming ?? []);
      } catch {
        if (active) setQueue([]);
      } finally { if (active) setQueueLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, [shown, expanded, user, playing?.trackUrl]);

  if (!user || !profile?.spotifyConnected || profile.showNowPlaying === false || !playing?.trackName) return null;
  if (!shown) return (
    <button type="button" onClick={() => { setShown(true); setExpanded(true); setPinned(true); setConfirmUnpin(false); }}
      className="fixed bottom-5 right-4 z-[115] inline-flex items-center gap-2 rounded-full border border-green-500/40 bg-[#101b15] px-3.5 py-2 font-syne text-xs text-green-300 shadow-xl transition-all hover:border-green-400 hover:bg-[#172b1d] sm:bottom-auto sm:right-5 sm:top-28"
      aria-label="Open Spotify mini player" data-testid="spotify-mini-open">
      <Headphones className="h-4 w-4" /> Spotify <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
    </button>
  );

  async function command(action: "pause" | "resume" | "previous" | "next") {
    if (!user || busy) return;
    setBusy(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/spotify/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ action }),
        cache: "no-store",
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null) as { message?: string } | null;
        throw new Error(json?.message || "Spotify couldn't perform that action.");
      }
      toast.success("Sent to Spotify");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Playback control failed.");
    } finally { setBusy(false); }
  }

  return (
    <section className="fixed bottom-4 right-3 z-[115] w-[min(94vw,350px)] overflow-hidden rounded-3xl border border-green-500/30 bg-[#101712]/95 text-white shadow-[0_22px_75px_rgba(0,0,0,.75)] backdrop-blur-xl sm:bottom-auto sm:right-5 sm:top-28"
      aria-label="Spotify global player" data-testid="spotify-global-player">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
        <span className="flex items-center gap-1.5 font-syne text-[10px] font-semibold uppercase tracking-[.15em] text-green-400">
          <Headphones className="h-3.5 w-3.5" /> {playing.isPlaying ? "Now playing" : "Paused on Spotify"}
        </span>
        <div className="flex gap-1">
          <button type="button" onClick={() => pinned ? setConfirmUnpin(true) : (setPinned(true), setConfirmUnpin(false))}
            title={pinned ? "Unpin player" : "Keep visible"}
            aria-label={pinned ? "Unpin player" : "Pin player"} aria-pressed={pinned}
            className="rounded-full px-2 py-1 font-noto text-[10px] text-green-300 hover:bg-white/10">{pinned ? "Pinned" : "Pin"}</button>
          <button type="button" onClick={() => setExpanded(v => !v)} aria-label={expanded ? "Collapse player" : "Show upcoming tracks"}
            className="rounded-full p-1.5 hover:bg-white/10">{expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</button>
          <button type="button" onClick={() => { setShown(false); setPinned(false); setConfirmUnpin(false); }} aria-label="Close player" className="rounded-full p-1.5 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
      </div>
      {confirmUnpin && (
        <div role="alertdialog" aria-label="Unpin Spotify player" className="flex flex-col gap-2 border-b border-green-500/25 bg-[#18271d] p-3">
          <p className="font-noto text-xs text-white/90">Unpin the player? It will auto-hide after a short time.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmUnpin(false)} className="rounded-full border border-white/20 px-3 py-1.5 font-noto text-xs text-white" data-testid="spotify-unpin-cancel">Cancel</button>
            <button type="button" onClick={() => { setPinned(false); setConfirmUnpin(false); }} className="rounded-full bg-green-500 px-3 py-1.5 font-noto text-xs text-black" data-testid="spotify-unpin-confirm">Unpin</button>
          </div>
        </div>
      )}
      <div className="flex items-center gap-3 p-3">
        {playing.albumArt ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={playing.albumArt} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
        ) : <div className="h-16 w-16 rounded-xl bg-green-500/15" />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-syne text-sm font-semibold" title={playing.trackName}>{playing.trackName}</p>
          <p className="truncate font-noto text-xs text-white/60">{playing.artistName}</p>
          <div className="mt-2 flex items-center gap-3">
            <button type="button" aria-label="Previous song" disabled={busy} onClick={() => void command("previous")} className="text-white/80 hover:text-white disabled:opacity-40"><SkipBack className="h-4 w-4" /></button>
            <button type="button" aria-label={playing.isPlaying ? "Pause Spotify" : "Resume Spotify"} disabled={busy}
              onClick={() => void command(playing.isPlaying ? "pause" : "resume")}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-green-500 text-black transition-colors hover:bg-green-400 disabled:opacity-40">
              {playing.isPlaying ? <Pause className="h-4 w-4" fill="currentColor" /> : <Play className="h-4 w-4" fill="currentColor" />}
            </button>
            <button type="button" aria-label="Next song" disabled={busy} onClick={() => void command("next")} className="text-white/80 hover:text-white disabled:opacity-40"><SkipForward className="h-4 w-4" /></button>
            <a href={playing.trackUrl} target="_blank" rel="noopener noreferrer" className="ml-auto font-noto text-[10px] text-green-400 hover:underline">Open Spotify ↗</a>
          </div>
        </div>
      </div>
      {expanded && (
        <div className="border-t border-white/10 px-3 pb-3 pt-2">
          <div className="mb-2 flex items-center gap-2 font-syne text-[10px] uppercase tracking-widest text-white/60">
            <ListMusic className="h-3.5 w-3.5" /> Up next
          </div>
          {queueLoading ? <p className="font-noto text-xs text-white/50">Checking Spotify queue…</p>
            : queue.length ? queue.slice(0, 3).map((track, i) => (
              <div key={track.url + i} className="flex items-center gap-2 py-1">
                {track.cover ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={track.cover} alt="" className="h-8 w-8 shrink-0 rounded-md object-cover" />
                ) : <div className="h-8 w-8 shrink-0 rounded-md bg-white/10" />}
                <div className="min-w-0"><p className="truncate font-syne text-xs">{track.name}</p>
                  <p className="truncate font-noto text-[10px] text-white/50">{track.artist}</p></div>
              </div>
            )) : <p className="font-noto text-xs text-white/50">Queue unavailable. Try reconnecting Spotify with playback permissions.</p>}
          <button type="button" onClick={() => connectSpotify(user.uid)}
            className="mt-2 font-noto text-[10px] text-green-400 hover:underline">
            Reconnect Spotify for playback controls
          </button>
          <p className="mt-1 font-noto text-[10px] text-white/40">Controls need Spotify Premium, an active device and permission.</p>
        </div>
      )}
    </section>
  );
}

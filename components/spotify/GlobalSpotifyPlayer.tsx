"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Headphones, ListMusic, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import toast from "react-hot-toast";
import { useTranslations } from "next-intl";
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
  const t = useTranslations("spotify");
  const common = useTranslations("common");
  const [playing, setPlaying] = useState<NowPlaying | null>(null);
  const [shown, setShown] = useState(false);
  const [announcementId, setAnnouncementId] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [confirmUnpin, setConfirmUnpin] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [queue, setQueue] = useState<QueueTrack[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const previousTrack = useRef<{ uid: string; key: string } | null>(null);
  const [visibleForUid, setVisibleForUid] = useState<string | null>(null);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid || !profile?.spotifyConnected || profile.showNowPlaying === false) return;
    return subscribeToNowPlaying(uid, current => {
      setPlaying(current);
      // Ignore missing/idle snapshots. Reconnects, pauses and polling updates
      // must not announce the same song again.
      const key = current?.trackUrl || (current?.trackName ? `${current.trackName}::${current.artistName ?? ""}` : "");
      if (!key) return;
      const previous = previousTrack.current;
      if (!previous || previous.uid !== uid) {
        // Initial snapshot establishes the baseline, not a fake track-change toast.
        previousTrack.current = { uid, key };
        return;
      }
      if (key === previous.key) return;
      previousTrack.current = { uid, key };
      if (current?.isPlaying) {
        setVisibleForUid(uid);
        setShown(true);
        setExpanded(true);
        setConfirmUnpin(false);
        setAnnouncementId((id) => id + 1);
      }
    });
  }, [uid, profile?.spotifyConnected, profile?.showNowPlaying]);

  useEffect(() => {
    if (!shown || pinned) return;
    const timeout = setTimeout(() => { setShown(false); setExpanded(false); }, 9000);
    return () => clearTimeout(timeout);
  }, [shown, pinned, announcementId]);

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

  // No permanent Spotify pill after dismissal/auto-hide. Only a NEW track
  // can make the global toast visible again, and not for a different account.
  if (!user || !profile?.spotifyConnected || profile.showNowPlaying === false || !playing?.trackName || visibleForUid !== uid) return null;
  if (!shown) return null;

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
      toast.success(t("sent"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("commandFailed"));
    } finally { setBusy(false); }
  }

  return (
    <section className="fixed bottom-4 right-3 z-[115] w-[min(94vw,350px)] overflow-hidden rounded-3xl border border-green-500/30 bg-[#101712]/95 text-white shadow-[0_22px_75px_rgba(0,0,0,.75)] backdrop-blur-xl sm:bottom-auto sm:right-5 sm:top-28"
      aria-label="Spotify global player" data-testid="spotify-global-player">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
        <span className="flex items-center gap-1.5 font-syne text-[10px] font-semibold uppercase tracking-[.15em] text-green-400">
          <Headphones className="h-3.5 w-3.5" /> {playing.isPlaying ? t("nowPlaying") : t("paused")}
        </span>
        <div className="flex gap-1">
          <button type="button" onClick={() => pinned ? setConfirmUnpin(true) : (setPinned(true), setConfirmUnpin(false))}
            title={pinned ? t("unpin") : t("keepVisible")}
            aria-label={pinned ? t("unpin") : t("pin")} aria-pressed={pinned}
            className="rounded-full px-2 py-1 font-noto text-[10px] text-green-300 hover:bg-white/10">{pinned ? t("pinned") : t("pin")}</button>
          <button type="button" onClick={() => setExpanded(v => !v)} aria-label={expanded ? t("collapse") : t("showQueue")}
            className="rounded-full p-1.5 hover:bg-white/10">{expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</button>
          <button type="button" onClick={() => { setShown(false); setExpanded(false); setPinned(false); setConfirmUnpin(false); }} aria-label={t("close")} className="rounded-full p-1.5 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
      </div>
      {confirmUnpin && (
        <div role="alertdialog" aria-label={t("unpin")} className="flex flex-col gap-2 border-b border-green-500/25 bg-[#18271d] p-3">
          <p className="font-noto text-xs text-white/90">{t("unpinQuestion")}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmUnpin(false)} className="rounded-full border border-white/20 px-3 py-1.5 font-noto text-xs text-white" data-testid="spotify-unpin-cancel">{common("cancel")}</button>
            <button type="button" onClick={() => { setPinned(false); setConfirmUnpin(false); }} className="rounded-full bg-green-500 px-3 py-1.5 font-noto text-xs text-black" data-testid="spotify-unpin-confirm">{t("unpin")}</button>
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
            <button type="button" aria-label={t("previous")} disabled={busy} onClick={() => void command("previous")} className="text-white/80 hover:text-white disabled:opacity-40"><SkipBack className="h-4 w-4" /></button>
            <button type="button" aria-label={playing.isPlaying ? t("pause") : t("resume")} disabled={busy}
              onClick={() => void command(playing.isPlaying ? "pause" : "resume")}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-green-500 text-black transition-colors hover:bg-green-400 disabled:opacity-40">
              {playing.isPlaying ? <Pause className="h-4 w-4" fill="currentColor" /> : <Play className="h-4 w-4" fill="currentColor" />}
            </button>
            <button type="button" aria-label={t("next")} disabled={busy} onClick={() => void command("next")} className="text-white/80 hover:text-white disabled:opacity-40"><SkipForward className="h-4 w-4" /></button>
            <a href={playing.trackUrl} target="_blank" rel="noopener noreferrer" className="ml-auto font-noto text-[10px] text-green-400 hover:underline">{t("openSpotify")} ↗</a>
          </div>
        </div>
      </div>
      {expanded && (
        <div className="border-t border-white/10 px-3 pb-3 pt-2">
          <div className="mb-2 flex items-center gap-2 font-syne text-[10px] uppercase tracking-widest text-white/60">
            <ListMusic className="h-3.5 w-3.5" /> {t("upNext")}
          </div>
          {queueLoading ? <p className="font-noto text-xs text-white/50">{t("queueLoading")}</p>
            : queue.length ? queue.slice(0, 3).map((track, i) => (
              <div key={track.url + i} className="flex items-center gap-2 py-1">
                {track.cover ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={track.cover} alt="" className="h-8 w-8 shrink-0 rounded-md object-cover" />
                ) : <div className="h-8 w-8 shrink-0 rounded-md bg-white/10" />}
                <div className="min-w-0"><p className="truncate font-syne text-xs">{track.name}</p>
                  <p className="truncate font-noto text-[10px] text-white/50">{track.artist}</p></div>
              </div>
            )) : <p className="font-noto text-xs text-white/50">{t("queueUnavailable")}</p>}
          <button type="button" onClick={() => connectSpotify(user.uid)}
            className="mt-2 font-noto text-[10px] text-green-400 hover:underline">
            {t("reconnect")}
          </button>
          <p className="mt-1 font-noto text-[10px] text-white/40">{t("premiumRequired")}</p>
        </div>
      )}
    </section>
  );
}

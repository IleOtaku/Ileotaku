"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ExternalLink, Headphones, Link2, Pause, Radio, RefreshCw } from "lucide-react";
import ListenAlongPanel from "./ListenAlongPanel";
import { useAuth } from "@/hooks/useAuth";
import { subscribeToUserProfile } from "@/lib/firestore";
import { listenAlong, subscribeToNowPlaying } from "@/lib/nowPlaying";
import { normalizeSpotifyJamInvite } from "@/lib/spotifyJam";
import { formatTime } from "@/lib/utils";
import type { NowPlaying, UserProfile } from "@/types";

export function SpotifyGlyph({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden>
      <circle cx="12" cy="12" r="11" fill="#1DB954" />
      <path d="M6.5 9.5c3-1 8-1 11 .8M7 13c2.5-.8 6.5-.7 9 .8M7.5 16.2c2-.6 5-.5 7 .6"
        stroke="#0b0b0b" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function EqualizerBars({ playing }: { playing: boolean }) {
  if (!playing) return null;
  return (
    <span className="flex items-end gap-[2px]" aria-hidden>
      <span className="eq-bar" style={{ animationDelay: "0ms" }} />
      <span className="eq-bar" style={{ animationDelay: "180ms" }} />
      <span className="eq-bar" style={{ animationDelay: "360ms" }} />
    </span>
  );
}

export function CompactNowPlayingRow({ data, onClick }: { data: NowPlaying; onClick?: () => void }) {
  const t = useTranslations("spotify");
  const label = data.trackName
    ? `${data.isPlaying ? t("listening") : t("pausedShort")} · ${data.trackName} · ${data.artistName ?? ""}`
    : data.lastTrackName
      ? `${t("lastPlayed")} · ${data.lastTrackName} · ${data.lastArtistName ?? ""}`
      : t("nothing");
  const className = `flex min-w-0 items-center gap-1.5 font-noto text-xs text-muted ${onClick ? "hover:text-text" : ""}`;
  const inner = <><SpotifyGlyph /><span className="min-w-0 truncate">{label}</span><EqualizerBars playing={data.isPlaying} /></>;
  return onClick
    ? <button type="button" onClick={onClick} className={className}>{inner}</button>
    : <div className={className}>{inner}</div>;
}

export interface NowPlayingCardProps {
  uid: string;
  compact?: boolean;
}

function durationLabel(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

/** Firestore pushes each successful host poll to all profile visitors. The visual clock
 * advances between snapshots. This displays status; Spotify controls actual playback. */
export default function NowPlayingCard({ uid, compact = false }: NowPlayingCardProps) {
  const { user: viewer } = useAuth();
  const t = useTranslations("spotify");
  const [targetProfile, setTargetProfile] = useState<UserProfile | null>(null);
  const [data, setData] = useState<NowPlaying | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [listenOpen, setListenOpen] = useState(false);
  const [clock, setClock] = useState(() => Date.now());

  useEffect(() => subscribeToUserProfile(uid, setTargetProfile), [uid]);
  useEffect(() => subscribeToNowPlaying(uid, setData), [uid]);

  // When the host is listening in Spotify but away from ÍléOtaku, visitors can
  // request a safe server-side refresh. The server throttles *all* viewers of
  // one profile together; private Spotify tokens never enter the client.
  useEffect(() => {
    if (!viewer || viewer.uid === uid || !targetProfile?.spotifyConnected ||
        targetProfile.showNowPlaying === false) return;
    let busy = false;
    let active = true;
    async function refresh() {
      if (!active || busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const idToken = await viewer!.getIdToken();
        if (!active) return;
        await fetch("/api/spotify/live", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + idToken },
          body: JSON.stringify({ uid }),
          cache: "no-store",
        });
      } catch { /* show the last known state, not an invented playback state */ }
      finally { busy = false; }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 12_000);
    const onFocus = () => { void refresh(); };
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [viewer, uid, targetProfile?.spotifyConnected, targetProfile?.showNowPlaying]);

  useEffect(() => {
    const interval = setInterval(() => setClock(Date.now()), 750);
    return () => clearInterval(interval);
  }, []);

  const canShow = targetProfile?.spotifyConnected === true && targetProfile.showNowPlaying !== false;
  if (!canShow || !data) return null;

  const jamUrl = normalizeSpotifyJamInvite(targetProfile?.spotifyJamInviteUrl ?? "");
  const isOwnProfile = viewer?.uid === uid;
  const stale = !data.syncedAtMs || clock - data.syncedAtMs > 65_000;
  const durationMs = Math.max(0, data.durationMs ?? 0);
  const elapsedSinceSync = data.isPlaying && !stale && data.syncedAtMs
    ? Math.max(0, clock - data.syncedAtMs) : 0;
  const displayProgress = Math.min(durationMs, Math.max(0, (data.progressMs ?? 0) + elapsedSinceSync));

  async function handleListenAlong() {
    if (!viewer || !data?.previewUrl || !data.trackName) return;
    try {
      await listenAlong(uid, viewer.uid, data.previewUrl, data.trackName);
      setListenOpen(true);
    } catch { /* listenAlong already logs errors */ }
  }

  const body = (
    <FullCardBody data={data} displayProgress={displayProgress} stale={stale}
      jamUrl={jamUrl} isOwnProfile={isOwnProfile}
      canListenAlong={!!viewer && viewer.uid !== uid} onListenAlong={handleListenAlong} />
  );
  const listenPanel = listenOpen && viewer ? (
    <ListenAlongPanel hostUid={uid}
      hostHandle={targetProfile?.handle ?? targetProfile?.displayName ?? "reader"}
      listenerUid={viewer.uid} onClose={() => setListenOpen(false)} />
  ) : null;

  if (compact) return (
    <div className="relative">
      <CompactNowPlayingRow data={data} onClick={() => setPopoverOpen(o => !o)} />
      {popoverOpen && (
        <div className="absolute left-0 top-full z-30 mt-2 w-[min(88vw,350px)]" onMouseLeave={() => setPopoverOpen(false)}>
          <div className="rounded-2xl border border-green-500/20 bg-bg2 p-4 shadow-2xl">{body}</div>
        </div>
      )}
      {listenPanel}
    </div>
  );

  return (
    <section data-testid="spotify-now-playing-card"
      className="relative overflow-hidden rounded-3xl border border-green-500/20 bg-[radial-gradient(circle_at_top_right,rgba(29,185,84,.13),transparent_50%),linear-gradient(120deg,rgba(18,24,19,.98),rgba(15,12,10,.98))] p-4 shadow-[0_18px_55px_rgba(0,0,0,.2)] sm:p-5" aria-label={t("nowPlaying")}>
      <div className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full bg-green-500/5 blur-3xl" />
      {body}
      {listenPanel}
    </section>
  );
}

function FullCardBody({
  data, displayProgress, stale, jamUrl, isOwnProfile, canListenAlong, onListenAlong,
}: {
  data: NowPlaying;
  displayProgress: number;
  stale: boolean;
  jamUrl: string | null;
  isOwnProfile: boolean;
  canListenAlong: boolean;
  onListenAlong: () => void;
}) {
  const t = useTranslations("spotify");
  const hasCurrentTrack = Boolean(data.trackName);
  const trackName = data.trackName || data.lastTrackName || "";
  const artistName = data.artistName || data.lastArtistName || "";
  const albumArt = data.albumArt || data.lastAlbumArt;
  const trackUrl = data.trackUrl || data.lastTrackUrl;
  if (!trackName) return (
    <div className="flex items-center gap-3 text-sm text-muted">
      <SpotifyGlyph className="h-7 w-7" /><span>{t("nothing")}</span>
    </div>
  );
  const isPlaying = hasCurrentTrack && data.isPlaying && !stale;
  const paused = hasCurrentTrack && !data.isPlaying;
  const pct = data.durationMs && data.durationMs > 0 ? Math.min(100, (displayProgress / data.durationMs) * 100) : 0;
  return (
    <div className="relative flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start">
      {albumArt ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img loading="lazy" src={albumArt} alt={`Album artwork for ${trackName}`}
          className="h-20 w-20 shrink-0 rounded-xl border border-white/10 object-cover shadow-lg sm:h-24 sm:w-24" />
      ) : (
        <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-bg3 sm:h-24 sm:w-24">
          <SpotifyGlyph className="h-9 w-9" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-syne text-[11px] font-semibold uppercase tracking-[.13em]">
          <SpotifyGlyph />
          <span className={isPlaying ? "text-green-400" : "text-muted"} data-testid="spotify-playback-status">
            {stale ? t("syncDelayed") : isPlaying ? t("nowPlaying") : paused ? t("pausedShort") : t("lastPlayed")}
          </span>
          {isPlaying ? <EqualizerBars playing /> : paused ? <Pause className="h-3 w-3 text-gold" /> : <Radio className="h-3 w-3 text-muted" />}
        </div>
        <p className="mt-2 truncate font-syne text-base font-semibold text-text sm:text-lg" title={trackName}>{trackName}</p>
        <p className="truncate font-noto text-xs text-muted" title={artistName}>{artistName}</p>
        {hasCurrentTrack && data.durationMs && data.durationMs > 0 ? (
          <div className="mt-3">
            <div data-testid="spotify-progress" className="relative h-2.5 w-full overflow-hidden rounded-full bg-white/25" role="progressbar"
              aria-label={t("seek")} aria-valuemin={0} aria-valuemax={data.durationMs}
              aria-valuenow={Math.round(displayProgress)} aria-valuetext={`${durationLabel(displayProgress)} of ${durationLabel(data.durationMs)}`}>
              <div className="h-full rounded-full bg-white shadow-[0_0_12px_rgba(255,255,255,.5)]"
                style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[11px] tabular-nums text-muted">
              <span>{durationLabel(displayProgress)}</span><span>{durationLabel(data.durationMs)}</span>
            </div>
            <p className="sr-only">{t("progressNotice")}</p>
          </div>
        ) : data.lastPlayedAt ? (
          <p className="mt-2 font-noto text-[11px] text-muted">Last heard {formatTime(data.lastPlayedAt)}</p>
        ) : null}
        {stale && hasCurrentTrack && (
          <p className="mt-1 flex items-center gap-1 text-[11px] text-gold/80">
            <RefreshCw className="h-3 w-3" /> {t("waiting")}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {jamUrl && (
            <a href={jamUrl} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full bg-green-600 px-3 py-2 font-syne text-xs font-semibold text-white transition-colors hover:bg-green-500">
              <Headphones className="h-3.5 w-3.5" /> {isOwnProfile ? t("openJam") : t("jam")}
            </a>
          )}
          {canListenAlong && hasCurrentTrack && data.isPlaying && !stale && data.previewUrl && !jamUrl && (
            <button type="button" onClick={onListenAlong}
              className="inline-flex items-center gap-1 rounded-full border border-green-500/30 px-3 py-2 font-syne text-xs text-green-400 hover:bg-green-500/10">
              <Headphones className="h-3.5 w-3.5" /> {t("preview")}
            </button>
          )}
          {trackUrl && (
            <a href={trackUrl} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-2 font-noto text-xs text-muted transition-colors hover:border-green-500/40 hover:text-green-400">
              <ExternalLink className="h-3.5 w-3.5" /> {t("openSpotify")}
            </a>
          )}
          {isOwnProfile && !jamUrl && (
            <Link href="/profile?tab=settings" className="inline-flex items-center gap-1 font-noto text-xs text-green-400 hover:underline">
              <Link2 className="h-3.5 w-3.5" /> {t("addJam")}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

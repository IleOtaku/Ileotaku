"use client";
import { useEffect, useState } from "react";
import type { AnimationEpisode, AnimationSeries } from "@/lib/animationCatalog";
import { auth } from "@/lib/firebase";

/** Rated series are checked on the server against the viewer's age, so send who's asking. */
export async function viewerHeaders(): Promise<HeadersInit> {
  // Wait for a returning visitor's session to load, or adults would be refused on a cold start.
  await auth.authStateReady().catch(() => {});
  const user = auth.currentUser;
  return user ? { Authorization: `Bearer ${await user.getIdToken()}` } : {};
}

async function failure(r: Response, fallback: string): Promise<Error> {
  const body = (await r.json().catch(() => ({}))) as { message?: string; error?: string };
  return new Error(r.status === 401 || r.status === 403 ? body.message || body.error || fallback : fallback);
}

/** One catalog fetch per page load, shared by every Screen view. */
let catalogPromise: Promise<AnimationSeries[]> | null = null;
const episodeCache = new Map<string, Promise<AnimationEpisode[]>>();

export function loadCatalog(): Promise<AnimationSeries[]> {
  if (!catalogPromise) {
    catalogPromise = viewerHeaders()
      .then((headers) => fetch("/api/animation", { headers }))
      .then(async (r) => {
        if (!r.ok) throw new Error("The animation catalog is unavailable right now.");
        return ((await r.json()) as { series: AnimationSeries[] }).series;
      })
      .catch((e) => { catalogPromise = null; throw e; });
  }
  return catalogPromise;
}

export function loadEpisodes(seriesId: string): Promise<AnimationEpisode[]> {
  let p = episodeCache.get(seriesId);
  if (!p) {
    p = viewerHeaders()
      .then((headers) => fetch("/api/animation/episodes?seriesId=" + encodeURIComponent(seriesId), { cache: "no-store", headers }))
      .then(async (r) => {
        if (!r.ok) throw await failure(r, "Episodes are unavailable.");
        return ((await r.json()) as { episodes: AnimationEpisode[] }).episodes;
      })
      .catch((e) => { episodeCache.delete(seriesId); throw e; });
    episodeCache.set(seriesId, p);
  }
  return p;
}

export function useScreenCatalog(): { series: AnimationSeries[]; loading: boolean; error: string } {
  const [state, setState] = useState<{ series: AnimationSeries[]; loading: boolean; error: string }>({ series: [], loading: true, error: "" });
  useEffect(() => {
    let live = true;
    loadCatalog()
      .then((series) => { if (live) setState({ series, loading: false, error: "" }); })
      .catch((e) => { if (live) setState({ series: [], loading: false, error: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, []);
  return state;
}

/** Drops the cached episode list, e.g. after an unlock changes what the viewer can watch. */
export function forgetEpisodes(seriesId: string): void {
  episodeCache.delete(seriesId);
}

export function useSeriesEpisodes(seriesId: string | null): { episodes: AnimationEpisode[]; loading: boolean; error: string; reload: () => void } {
  const [state, setState] = useState<{ key: string | null; episodes: AnimationEpisode[]; error: string }>({ key: null, episodes: [], error: "" });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!seriesId) return;
    let live = true;
    loadEpisodes(seriesId)
      .then((episodes) => { if (live) setState({ key: seriesId, episodes, error: "" }); })
      .catch((e) => { if (live) setState({ key: seriesId, episodes: [], error: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [seriesId, version]);
  const current = state.key === seriesId;
  const reload = () => { if (seriesId) { forgetEpisodes(seriesId); setVersion((v) => v + 1); } };
  return { episodes: current ? state.episodes : [], loading: !!seriesId && !current, error: current ? state.error : "", reload };
}

/** Sort for discovery: plays first, then newest. */
export function popularity(s: AnimationSeries): number {
  const recent = Date.parse(s.latestEpisodeAt || s.updatedAt || s.createdAt || "") || 0;
  return (s.plays ?? 0) * 1e13 + recent;
}

/** Episodes Screen plays itself: our own stream, a protected (paid) video played through signed
 * links, or an official YouTube upload. */
export function isPlayable(ep: Pick<AnimationEpisode, "playback" | "youtubeId" | "protected"> | undefined | null): boolean {
  return !!ep && (!!ep.playback || ep.protected === true || (typeof ep.youtubeId === "string" && /^[A-Za-z0-9_-]{11}$/.test(ep.youtubeId)));
}

/** A paid episode this viewer still has to unlock. */
export function isLocked(ep: Pick<AnimationEpisode, "access"> | undefined | null): boolean {
  return ep?.access === "locked";
}

export function episodeLabel(ep: Pick<AnimationEpisode, "episodeNumber" | "externalPlaylist">, single = false): string {
  if (ep.externalPlaylist || ep.episodeNumber === 0) return "Official";
  return single ? "Film" : `E${ep.episodeNumber}`;
}

export function minutes(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds)) return "";
  const m = Math.round(seconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.max(1, m)}m`;
}

/** Stable gradient art for series without artwork yet. */
export function fallbackHue(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

/** One series: from the shared catalog, or fetched directly when it isn't in the browse list. */
export function useSeries(id: string): { series: AnimationSeries | undefined; loading: boolean } {
  const { series: catalog, loading } = useScreenCatalog();
  const listed = catalog.find((s) => s.id === id);
  const [direct, setDirect] = useState<{ id: string; series: AnimationSeries | null } | null>(null);
  useEffect(() => {
    if (loading || listed) return;
    let live = true;
    viewerHeaders()
      .then((headers) => fetch("/api/animation?id=" + encodeURIComponent(id), { cache: "no-store", headers }))
      .then(async (r) => (r.ok ? ((await r.json()) as { series: AnimationSeries }).series : null))
      .catch(() => null)
      .then((series) => { if (live) setDirect({ id, series }); });
    return () => { live = false; };
  }, [id, loading, listed]);
  if (listed) return { series: listed, loading: false };
  if (loading) return { series: undefined, loading: true };
  return { series: direct?.id === id ? direct.series ?? undefined : undefined, loading: direct?.id !== id };
}

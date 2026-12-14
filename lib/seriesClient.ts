import { auth } from "./firebase";
import { authenticatedJson } from "./apiClient";
import type { CreatorPost } from "@/types";
import type { ContinueSeriesItem, SeriesPartSummary, SeriesViewerState, ShortSeries } from "./shortSeries";

export interface SeriesDetail {
  series: ShortSeries;
  parts: SeriesPartSummary[];
  posts: CreatorPost[];
  viewer: SeriesViewerState;
}

/** Works signed out too (no progress or follow state then). */
async function publicGet<T>(path: string): Promise<T> {
  if (auth.currentUser) return authenticatedJson<T>(path);
  const response = await fetch(path, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? "Couldn't load this series.");
  return data as T;
}

/** One detail request per series per page view, shared by the bar, sheet and player. */
const detailCache = new Map<string, Promise<SeriesDetail>>();

export function getSeriesDetail(seriesId: string, { fresh = false } = {}): Promise<SeriesDetail> {
  if (fresh) detailCache.delete(seriesId);
  let p = detailCache.get(seriesId);
  if (!p) {
    p = publicGet<SeriesDetail & { success: boolean }>(`/api/series/${encodeURIComponent(seriesId)}`);
    p.catch(() => detailCache.delete(seriesId));
    detailCache.set(seriesId, p);
  }
  return p;
}

export async function listMySeries(uid: string): Promise<ShortSeries[]> {
  const data = await publicGet<{ series: ShortSeries[] }>(`/api/series?owner=${encodeURIComponent(uid)}`);
  return data.series;
}

export async function createSeries(input: { title: string; description?: string; aiGenerated?: boolean }): Promise<ShortSeries> {
  const data = await authenticatedJson<{ series: ShortSeries }>("/api/series", { action: "create", ...input });
  return data.series;
}

export async function addPostToSeries(seriesId: string, postId: string): Promise<number> {
  const data = await authenticatedJson<{ part: number }>("/api/series", { action: "attach", seriesId, postId });
  detailCache.delete(seriesId);
  return data.part;
}

export async function updateMySeries(seriesId: string, patch: { title?: string; description?: string; complete?: boolean }): Promise<ShortSeries> {
  const data = await authenticatedJson<{ series: ShortSeries }>("/api/series", { action: "update", seriesId, ...patch });
  detailCache.delete(seriesId);
  return data.series;
}

export async function followSeries(seriesId: string, follow: boolean): Promise<boolean> {
  const data = await authenticatedJson<{ following: boolean }>(`/api/series/${encodeURIComponent(seriesId)}`, { action: follow ? "follow" : "unfollow" });
  detailCache.delete(seriesId);
  return data.following;
}

/** Best effort: progress never interrupts watching. */
export async function markPartWatched(seriesId: string, part: number): Promise<SeriesViewerState | null> {
  if (!auth.currentUser) return null;
  try {
    const data = await authenticatedJson<{ viewer: SeriesViewerState }>(`/api/series/${encodeURIComponent(seriesId)}`, { action: "progress", part });
    return data.viewer;
  } catch {
    return null;
  }
}

export async function getContinueWatching(): Promise<ContinueSeriesItem[]> {
  if (!auth.currentUser) return [];
  const data = await authenticatedJson<{ items: ContinueSeriesItem[] }>("/api/series/continue");
  return data.items;
}

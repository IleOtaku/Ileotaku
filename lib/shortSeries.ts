/**
 * Short-video series ("AI Shorts series"): a creator groups their short videos
 * into numbered parts so viewers can binge them in order.
 *
 * Compared with TikTok's playlists, anyone can start one (no follower gate),
 * every part is labelled "Part N of M" wherever it shows up, viewers resume
 * where they left off on any device, the next part plays automatically, and
 * viewers can follow a series to hear about new parts.
 *
 * Pure helpers here are shared by the API routes and the UI and covered by
 * scripts/test-short-series.cjs.
 */

export const SERIES_TITLE_MAX = 60;
export const SERIES_DESCRIPTION_MAX = 280;
/** A creator can run this many series at once. */
export const MAX_SERIES_PER_CREATOR = 50;
/** Parts shown for one series (newest beyond this are still reachable from the feed). */
export const MAX_PARTS = 300;
/** Watched part numbers remembered per series. */
export const MAX_WATCHED = 500;
/** A part counts as "new" for a follower for this long after it is posted. */
export const NEW_PART_DAYS = 7;

export interface ShortSeries {
  id: string;
  ownerUid: string;
  ownerName: string;
  ownerHandle?: string | null;
  title: string;
  description: string;
  coverUrl: string | null;
  partCount: number;
  followerCount: number;
  complete: boolean;
  aiGenerated: boolean;
  createdAt: string;
  updatedAt: string;
  lastPartAt: string | null;
}

export interface SeriesPartSummary {
  postId: string;
  /** Position in the series, 1-based, after sorting. Stays gap-free if a part is deleted. */
  part: number;
  posterUrl: string | null;
  duration: number | null;
  caption: string;
  createdAt: string;
  viewCount: number;
  /** Paid parts only (docs/paid-episodes.md): the price now and whether this viewer can watch. */
  paidPrice?: number;
  paidAccess?: import("./paidMedia").PaidAccess;
}

export interface SeriesViewerState {
  following: boolean;
  watched: number[];
  lastPart: number | null;
  resumePart: number;
}

export interface ContinueSeriesItem {
  seriesId: string;
  title: string;
  coverUrl: string | null;
  ownerName: string;
  nextPart: number;
  partCount: number;
  newParts: number;
}

/** Trimmed title, or an error message. */
export function cleanSeriesTitle(value: unknown): { ok: true; title: string } | { ok: false; error: string } {
  const title = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!title) return { ok: false, error: "Give your series a name." };
  if (title.length > SERIES_TITLE_MAX) return { ok: false, error: `Series names are at most ${SERIES_TITLE_MAX} characters.` };
  return { ok: true, title };
}

export function cleanSeriesDescription(value: unknown): string {
  return typeof value === "string" ? value.replace(/[ \t]+/g, " ").trim().slice(0, SERIES_DESCRIPTION_MAX) : "";
}

/**
 * Orders a series' parts by their stored part number (then posting time) and
 * renumbers them 1..n, so a deleted part never leaves a gap.
 */
export function orderParts<T extends { seriesPart?: unknown; createdAt?: unknown }>(posts: T[]): Array<T & { part: number }> {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number.MAX_SAFE_INTEGER);
  return posts
    .slice()
    .sort((a, b) => num(a.seriesPart) - num(b.seriesPart) || String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")))
    .map((p, i) => ({ ...p, part: i + 1 }));
}

/**
 * Where "Continue" should start: the first part after the furthest one watched,
 * else the first unwatched part, else the last part (everything watched).
 */
export function resumePartFor(watched: number[], partCount: number): number {
  if (partCount < 1) return 1;
  const seen = new Set(watched.filter((n) => Number.isInteger(n) && n >= 1 && n <= partCount));
  if (seen.size === 0) return 1;
  const furthest = Math.max(...seen);
  if (furthest < partCount) return furthest + 1;
  for (let n = 1; n <= partCount; n++) if (!seen.has(n)) return n;
  return partCount;
}

/** Adds a watched part, keeping the list sorted, unique and bounded. */
export function addWatched(watched: unknown, part: number): number[] {
  const list = Array.isArray(watched) ? watched.filter((n): n is number => Number.isInteger(n) && n >= 1) : [];
  if (Number.isInteger(part) && part >= 1) list.push(part);
  return [...new Set(list)].sort((a, b) => a - b).slice(-MAX_WATCHED);
}

/** Parts after the furthest watched one: what a returning viewer hasn't seen yet. */
export function unseenAfterFurthest(watched: number[], partCount: number): number {
  if (!watched.length) return partCount;
  return Math.max(0, partCount - Math.max(...watched));
}

/** "Part 3 of 7", or "Part 3" when the total isn't known. */
export function partLabel(part: number | null | undefined, partCount?: number | null): string {
  if (!part) return "";
  return partCount && partCount >= part ? `Part ${part} of ${partCount}` : `Part ${part}`;
}

export function seriesPlayerHref(seriesId: string, part?: number | null): string {
  return `/feed/series/${encodeURIComponent(seriesId)}${part ? `?part=${part}` : ""}`;
}

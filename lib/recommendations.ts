/**
 * Missing Features sprint — Part 6: a lightweight "you might like" engine. Reuses
 * getAllPublishedSeries() (already the one shared, index-free candidate pool every other browse
 * surface reads from — see its own doc comment) rather than a fresh `array-contains-any` + orderBy
 * query, which would need its own composite index for no real benefit at this app's scale.
 */
import { getHistory } from "./firestore";
import { getAllPublishedSeries, getPublishedSeries } from "./publishedSeries";
import { getUserProfile } from "./firestore";
import type { PublishedSeries } from "@/types";

const FALLBACK_GENRES = ["Action", "Fantasy"];

/** Genres inferred from what `uid` has actually read (library + recent history), most-read first.
 * Falls back to FALLBACK_GENRES for a reader with no read history yet, so a brand-new account
 * still gets a reasonable starting set of recommendations instead of an empty list. */
async function inferGenres(readWorkIds: string[]): Promise<string[]> {
  const sample = readWorkIds.slice(0, 20);
  const works = await Promise.all(sample.map((id) => getPublishedSeries(id)));
  const counts = new Map<string, number>();
  works.forEach((w) => w?.genres.forEach((g) => counts.set(g, (counts.get(g) ?? 0) + 1)));
  if (counts.size === 0) return FALLBACK_GENRES;
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([g]) => g);
}

/** Ranked "you might like" recommendations for `uid` — genre-matched to their reading history,
 * excluding anything already in their library or read, scored by a blend of popularity, rating,
 * bookmarks and genre-overlap strength. */
export async function getRecommendations(uid: string, take = 10): Promise<PublishedSeries[]> {
  const [profile, history] = await Promise.all([getUserProfile(uid), getHistory(uid, 50)]);
  const readWorkIds = Array.from(new Set([...(profile?.readingList ?? []), ...history.map((h) => h.mangaId)]));
  const genresToUse = await inferGenres(readWorkIds);

  const all = await getAllPublishedSeries();
  const readSet = new Set(readWorkIds);
  const candidates = all.filter((w) => !w.isClassic && !readSet.has(w.id) && w.genres?.some((g) => genresToUse.includes(g)));

  const scored = candidates.map((work) => ({
    work,
    score:
      (work.totalReads ?? 0) * 0.3 +
      (work.averageRating ?? 0) * 20 +
      (work.totalBookmarks ?? 0) * 0.5 +
      genresToUse.filter((g) => work.genres?.includes(g)).length * 15,
  }));

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, take)
    .map((s) => s.work);
}

/** Same ranking, but seeded from ONE just-finished series' genres instead of the reader's whole
 * history — powers the "You might also like" card shown right after finishing a series. */
export async function getSimilarSeries(seriesId: string, take = 6): Promise<PublishedSeries[]> {
  const series = await getPublishedSeries(seriesId);
  if (!series) return [];
  const genresToUse = series.genres.length > 0 ? series.genres : FALLBACK_GENRES;
  const all = await getAllPublishedSeries();
  const candidates = all.filter((w) => !w.isClassic && w.id !== seriesId && w.genres?.some((g) => genresToUse.includes(g)));
  const scored = candidates.map((work) => ({
    work,
    score:
      (work.totalReads ?? 0) * 0.3 +
      (work.averageRating ?? 0) * 20 +
      (work.totalBookmarks ?? 0) * 0.5 +
      genresToUse.filter((g) => work.genres?.includes(g)).length * 15,
  }));
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, take)
    .map((s) => s.work);
}

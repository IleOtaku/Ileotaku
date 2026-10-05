/**
 * Missing Features sprint — Part 18: the mature-content age gate. `PublishedSeries.ageRating`
 * (G/PG/PG-13/R) is set by an admin at approval time (see approveWork() in lib/admin.ts) — this is
 * a DIFFERENT field from the pre-existing free-text `contentRating` ("All Ages"/"Teen"/"Mature"),
 * which already meant something else across this codebase and isn't reused here to avoid
 * reinterpreting every existing series' rating under a new, incompatible scale.
 */
import type { PublishedSeries, UserProfile } from "@/types";

/** True only for an account that has explicitly completed age verification as 18+. A signed-out
 * visitor, or any account that hasn't set `isAdult` yet (including every account that existed
 * before this gate did), is treated as NOT an adult — the safer default for filtering. */
export function isAdultReader(profile: UserProfile | null | undefined): boolean {
  return profile?.isAdult === true;
}

/** Client-side filter for Browse/Explore/Search result lists — a series with no `ageRating` set
 * (every series published before this gate existed) is never hidden by it, only an explicit "R". */
export function filterForAudience<T extends { ageRating?: PublishedSeries["ageRating"] }>(
  items: T[],
  isAdult: boolean
): T[] {
  if (isAdult) return items;
  return items.filter((item) => item.ageRating !== "R");
}

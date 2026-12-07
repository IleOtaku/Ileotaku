/**
 * Seasonal themes. While a season is on, the app dresses for it (components/season/SeasonLayer):
 * snow, lights under the navbar, a greeting on the home page, and a link to the season's limited
 * pack. Each season switches itself on and off by date; no deploy needed.
 *
 * Christmas 2026 runs until midnight, 6 January 2027 (Lagos), the same moment its pack leaves the
 * store for good.
 *
 * Pure and client-safe.
 */
import { CHRISTMAS_2026_WINDOW } from "./packs";

export interface Season {
  id: string;
  theme: "christmas";
  from: string;
  until: string;
  greeting: string;
  line: string;
  packId?: string;
  snow: string[];
}

export const SEASONS: readonly Season[] = [
  {
    id: "christmas-2026",
    theme: "christmas",
    from: CHRISTMAS_2026_WINDOW.from,
    until: CHRISTMAS_2026_WINDOW.until,
    greeting: "Merry Christmas 2026",
    line: "From all of us at ÍléOtaku: thank you for reading, writing and being here this year. 🎄",
    packId: "christmas-2026",
    snow: ["❄", "❅", "❆", "✦"],
  },
];

export function activeSeason(now = Date.now()): Season | null {
  return SEASONS.find((s) => Date.parse(s.from) <= now && now < Date.parse(s.until)) ?? null;
}

/** Whole days left in the season. */
export function seasonDaysLeft(season: Season, now = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(season.until) - now) / 86_400_000));
}

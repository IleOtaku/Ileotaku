/**
 * Paid episodes: animation episodes and AI Shorts series parts that a monetised creator charges for.
 * Client-safe rules shared by the studio, the players and the server (docs/paid-episodes.md).
 *
 * - Only creators who can price chapters (an approved creator badge AND monetisation on) can charge.
 *   Anyone else's prices are ignored: everything they publish stays free.
 * - The opening episode / part is always free, so viewers can try a series.
 * - Prices are whole coins. Platinum members can pay with monthly credits instead (1 credit = 1 coin).
 * - A paid video is served only through short-lived signed links, issued per viewer after they've
 *   unlocked it (lib/server/protectedVideo.ts). Its normal public link is switched off.
 */
import { canPriceChapters } from "./chapterPricing";

export const FREE_EPISODES = 1;
export const MAX_EPISODE_PRICE = 30;
export const FREE_SHORT_PARTS = 1;
export const MAX_SHORT_PART_PRICE = 10;
export const MIN_PAID_MEDIA_PRICE = 1;

/** How long a signed playback link works. Long enough for a feature-length episode with pauses. */
export const PAID_LINK_SECONDS = 6 * 60 * 60;

type Author = Parameters<typeof canPriceChapters>[0];

function validPrice(value: unknown, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= MIN_PAID_MEDIA_PRICE && (value as number) <= max;
}

/** What an animation episode costs right now. 0 = free. Fails free on anything unexpected. */
export function episodePrice(episodeNumber: unknown, storedCoins: unknown, author: Author): number {
  if (!Number.isInteger(episodeNumber) || (episodeNumber as number) <= FREE_EPISODES || !canPriceChapters(author)) return 0;
  return validPrice(storedCoins, MAX_EPISODE_PRICE) ? storedCoins : 0;
}

/** What an AI Shorts series part costs right now. 0 = free. */
export function shortPartPrice(part: unknown, storedCoins: unknown, author: Author): number {
  if (!Number.isInteger(part) || (part as number) <= FREE_SHORT_PARTS || !canPriceChapters(author)) return 0;
  return validPrice(storedCoins, MAX_SHORT_PART_PRICE) ? storedCoins : 0;
}

/** The problem with a price a creator is trying to set, or null when it's fine. 0 makes it free. */
export function priceProblem(kind: "episode" | "short", position: unknown, coins: unknown, author: Author): string | null {
  if (coins === 0) return null;
  const free = kind === "episode" ? FREE_EPISODES : FREE_SHORT_PARTS;
  const max = kind === "episode" ? MAX_EPISODE_PRICE : MAX_SHORT_PART_PRICE;
  const noun = kind === "episode" ? "episode" : "part";
  if (!canPriceChapters(author)) return "Paid episodes are for verified creators with monetisation turned on.";
  if (!Number.isInteger(position) || (position as number) <= free) return `The first ${noun} is always free so people can try your series.`;
  if (!validPrice(coins, max)) return `Choose a price from ${MIN_PAID_MEDIA_PRICE} to ${max} coins, or 0 for free.`;
  return null;
}

/** users/{uid}/unlocked/{id}: one document per thing a viewer has paid for. */
export function episodeUnlockId(seriesId: string, episodeId: string): string {
  return `anim:${seriesId}:${episodeId}`;
}
export function shortUnlockId(postId: string): string {
  return `short:${postId}`;
}

/** Whether this viewer can watch a paid item without paying (again). */
export type PaidAccess = "free" | "owner" | "unlocked" | "complimentary" | "locked";

export function coinsLabel(n: number): string {
  return `${n} coin${n === 1 ? "" : "s"}`;
}

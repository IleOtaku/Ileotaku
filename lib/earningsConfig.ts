/**
 * Creator-economy constants and money helpers, in one client-safe place (no server imports) so the
 * accountant UI, the server ledger (lib/server/creatorLedger.ts), the creator's Payout tab and the
 * public Creator Agreement all quote the same numbers. Change a number here and every surface follows.
 *
 * Money is stored and computed in integer KOBO (₦1 = 100 kobo). Naira floats only ever appear at the
 * display edge, via formatKobo()/formatNGN().
 */

/** Legacy display fallback for pre-cost-basis ledger rows only. It is never used to create cash
 * earnings: only coins with a verified Paystack cost basis earn creators money. */
export const COIN_TO_NGN = 6;

/** Creator share of each income stream, in basis points (10000 = 100%). These MUST match the
 * published Creator Agreement (app/creator-agreement/page.tsx renders from this object). Each
 * share applies to the verified NGN value behind the activity:
 *  - chapterUnlock: the cost basis of the Purchased Coins the reader spent.
 *  - tip: the cost basis of the Purchased Coins the tipper sent.
 *  - stickerSale: the cost basis of the Purchased Coins a buyer spent on the creator's sticker pack.
 *  - platinum: each subscriber's recognised monthly fee, split across the creators THEY read
 *    (user-centric — a reader's money only ever goes to what that reader actually read). */
export const CREATOR_SHARE_BPS = {
  chapterUnlock: 7000,
  tip: 8500,
  stickerSale: 7000,
  platinum: 6000,
} as const;

/** Percent view of CREATOR_SHARE_BPS for copy and charts. */
export const CREATOR_SPLITS = {
  coinUnlocks: CREATOR_SHARE_BPS.chapterUnlock / 10000,
  tips: CREATOR_SHARE_BPS.tip / 10000,
  stickerSales: CREATOR_SHARE_BPS.stickerSale / 10000,
  platinum: CREATOR_SHARE_BPS.platinum / 10000,
  /** Feed ads and boosts stay with the platform during the launch period. */
  adRevenue: 0,
} as const;

/** Balances below this roll over to the next payout run — nothing is ever forfeited. Chosen so a
 * Paystack transfer fee (₦10–₦50, paid by the platform) is never a large slice of a payout. */
export const MIN_PAYOUT_KOBO = 100_000; // ₦1,000

/** A finished month's Platinum pool is closed this long after month-end, so late read receipts
 * and refunds land before money is allocated. */
export const PLATINUM_CLOSE_GRACE_MS = 2 * 24 * 60 * 60 * 1000;

/** Largest single manual ledger adjustment (either sign) an accountant may propose. */
export const MAX_ADJUSTMENT_KOBO = 50_000_000; // ₦500,000

/** Paystack NGN transfer fee schedule (paid by the platform, never deducted from creators). */
export function paystackTransferFeeKobo(amountKobo: number): number {
  if (amountKobo <= 500_000) return 1_000; // ≤ ₦5,000 → ₦10
  if (amountKobo <= 5_000_000) return 2_500; // ≤ ₦50,000 → ₦25
  return 5_000; // → ₦50
}

export const nairaToKobo = (naira: number): number => Math.round(naira * 100);
export const koboToNaira = (kobo: number): number => kobo / 100;

export function formatNGN(amount: number): string {
  return `₦${(Math.round(amount * 100) / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
}

export function formatKobo(kobo: number): string {
  const sign = kobo < 0 ? "−" : "";
  return sign + formatNGN(Math.abs(kobo) / 100);
}

/** "YYYY-MM" of a Date, in UTC — matches every stored createdAt ISO string. */
export function periodKeyOf(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidPeriod(period: unknown): period is string {
  return typeof period === "string" && PERIOD_PATTERN.test(period);
}

/** [start, end) of a "YYYY-MM" month in UTC. */
export function periodBounds(period: string): { start: Date; end: Date } {
  const [y, m] = period.split("-").map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

/** The last `count` calendar months (most recent first), including the current one. */
export function recentPeriods(count = 6, from: Date = new Date()): string[] {
  return Array.from({ length: count }, (_, i) =>
    periodKeyOf(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - i, 1)))
  );
}

export function periodLabel(period: string): string {
  const { start } = periodBounds(period);
  return start.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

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
 * published Creator Agreement (app/creator-agreement/page.tsx renders from this object). Every
 * share is of the NET money behind the activity: what the reader paid, minus VAT and the Paystack
 * fee (see netRevenueKobo), so the platform never pays a share of money it didn't keep.
 *  - chapterUnlock: the net value of the Purchased Coins the reader spent.
 *  - tip: the net value of the Purchased Coins the tipper sent.
 *  - stickerSale: the net value of the Purchased Coins a buyer spent on the creator's sticker pack.
 *  - flairPackSale: the net value of the Purchased Coins a buyer spent on the creator's flair pack
 *    (lib/packs.ts). Every creator pack sells at the same price; only admins can raise one.
 *  - gift: the net value of the Purchased Coins behind a gift (lib/gifts.ts). The platform keeps 20%
 *    for running the gift animations, the gifting surfaces and payments.
 *  - platinum: of each subscriber's own net monthly fee, paid out per Platinum credit they spend on
 *    a creator's chapter (PLATINUM_MONTHLY_CREDITS). Credits they don't use stay with the platform. */
export const CREATOR_SHARE_BPS = {
  chapterUnlock: 7000,
  tip: 8500,
  stickerSale: 7000,
  flairPackSale: 7000,
  gift: 8000,
  platinum: 6000,
} as const;

/** Percent view of CREATOR_SHARE_BPS for copy and charts. */
export const CREATOR_SPLITS = {
  coinUnlocks: CREATOR_SHARE_BPS.chapterUnlock / 10000,
  tips: CREATOR_SHARE_BPS.tip / 10000,
  stickerSales: CREATOR_SHARE_BPS.stickerSale / 10000,
  flairPackSales: CREATOR_SHARE_BPS.flairPackSale / 10000,
  gifts: CREATOR_SHARE_BPS.gift / 10000,
  platinum: CREATOR_SHARE_BPS.platinum / 10000,
  /** All ad revenue (ÍléOtaku Ads, docs/in-house-ads.md) stays with the platform; creators earn nothing from ads. */
  adRevenue: 0,
} as const;

/** VAT included in every price, in basis points (750 = 7.5%, Nigeria's rate). Creator shares are
 * worked out after removing it. Set to 0 only if the business is confirmed VAT-exempt. */
export const VAT_BPS = 750;

/** Earnings wait this long before they can be paid out, so a card dispute or refund (most arrive
 * within a month) is caught before the money has left. Applies to earnings made from now on;
 * entries already posted keep the release date they were given. */
export const EARNINGS_HOLD_DAYS = 31;
export const EARNINGS_HOLD_MS = EARNINGS_HOLD_DAYS * 24 * 60 * 60 * 1000;

/** Platinum: chapter-unlock credits every member gets each calendar month (1 credit = 1 coin of a
 * chapter's price). Unused credits don't roll over. Creators are paid for each credit spent on
 * their chapters from that member's own fee: CREATOR_SHARE_BPS.platinum of the member's net
 * monthly revenue ÷ this number. Sized so a credit pays creators at least what a coin from the
 * best-value pack does (₦2,000/month → about ₦3.66 per credit; annual → about ₦3.03; a coin
 * unlock pays ₦2.47–₦3.84). */
export const PLATINUM_MONTHLY_CREDITS = 300;

/** Animation episodes are free to watch, so animators are paid from Platinum another way: each
 * episode a paying member finishes in a month (once per episode) earns the animator this many
 * credits' worth from that member's creator pool, at the member's credit rate. It comes out of
 * what the member's credits didn't use, never out of the platform's share, and is scaled down
 * if a member watches more than their remaining pool covers. Paid when the month closes. */
export const ANIMATION_EPISODE_CREDITS = 10;

/** The VAT inside a VAT-inclusive amount. */
export function vatInKobo(grossKobo: number): number {
  if (!Number.isSafeInteger(grossKobo) || grossKobo <= 0) return 0;
  return Math.round((grossKobo * VAT_BPS) / (10000 + VAT_BPS));
}

/** Paystack's fee on a local Nigerian card/transfer payment: 1.5%, plus ₦100 from ₦2,500, capped at
 * ₦2,000. Used only when Paystack's own reported fee isn't available. */
export function estimatePaystackFeeKobo(grossKobo: number): number {
  if (!Number.isSafeInteger(grossKobo) || grossKobo <= 0) return 0;
  const fee = Math.ceil(grossKobo * 0.015) + (grossKobo >= 250_000 ? 10_000 : 0);
  return Math.min(fee, 200_000);
}

/** What the platform actually keeps from a payment: the price, minus the VAT inside it, minus the
 * Paystack fee the platform paid (0 when the customer paid the fee). Creator shares are taken from
 * this, never from the gross price. */
export function netRevenueKobo(grossKobo: number, merchantFeeKobo: number = estimatePaystackFeeKobo(grossKobo)): number {
  if (!Number.isSafeInteger(grossKobo) || grossKobo <= 0) return 0;
  const fee = Number.isSafeInteger(merchantFeeKobo) && merchantFeeKobo > 0 ? merchantFeeKobo : 0;
  return Math.max(0, grossKobo - vatInKobo(grossKobo) - fee);
}

/** For older Purchased Coins bought before net values were recorded: the share of their price that
 * was kept after VAT and a typical 1.5% fee. */
export const LEGACY_NET_RATIO = 1 - VAT_BPS / (10000 + VAT_BPS) - 0.015;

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

/**
 * Canonical prices for everything that can be bought — and the ONLY copy of them.
 *
 * This module is deliberately pure (no firebase, no client-only imports) so the server-side
 * payment routes can import the same numbers the UI quotes. That matters for more than tidiness:
 * app/api/paystack/settle validates the amount Paystack actually charged against the price of the
 * thing being claimed, so if the server read prices from a second, drifting copy, a stale number
 * would either reject legitimate payments or accept underpayments.
 *
 * lib/payments.ts re-exports these so existing importers keep working unchanged.
 */
import type { PlatinumTier } from "@/types";

export interface CoinPack {
  id: string;
  coins: number;
  bonus: number;
  /** Actual charge amount and currency — Paystack settles in NGN. */
  priceNGN: number;
  /** Display-only approximate USD equivalent, shown alongside the NGN price. */
  priceUSD: number;
  label: string;
  bestValue?: boolean;
  /** Big packs for gifting (lib/gifts.ts), at a flat ₦4 a coin. Shown in their own row. */
  gifting?: boolean;
}

/** NGN is the real charge currency; USD is an approximate equivalent for display only (~₦1,500/$1). */
/** Every coin is a Purchased Coin with a real naira cost basis. Bigger packs are a volume discount
 * (more coins per naira), never "bonus" coins — so every coin spent on a creator's chapter pays
 * that creator from real money. `bonus` is kept at 0 for the settlement/reconciliation shape. */
export const COIN_PACKS: CoinPack[] = [
  { id: "pack-50", coins: 50, bonus: 0, priceNGN: 300, priceUSD: 0.2, label: "50 coins" },
  { id: "pack-130", coins: 130, bonus: 0, priceNGN: 700, priceUSD: 0.47, label: "130 coins" },
  { id: "pack-300", coins: 330, bonus: 0, priceNGN: 1500, priceUSD: 1, label: "330 coins", bestValue: true },
  { id: "pack-800", coins: 880, bonus: 0, priceNGN: 3500, priceUSD: 2.33, label: "880 coins" },
  // Gifting packs: ₦4 a coin flat (never cheaper per coin than pack-800, so BEST_COIN_COST_NGN and
  // every coin-parity price stay where they are). Sized to the gift ladder: ₦2,000 → ₦1,000,000.
  { id: "pack-2500", coins: 2_500, bonus: 0, priceNGN: 10_000, priceUSD: 6.67, label: "2,500 coins", gifting: true },
  { id: "pack-12500", coins: 12_500, bonus: 0, priceNGN: 50_000, priceUSD: 33.33, label: "12,500 coins", gifting: true },
  { id: "pack-50000", coins: 50_000, bonus: 0, priceNGN: 200_000, priceUSD: 133.33, label: "50,000 coins", gifting: true },
  { id: "pack-250000", coins: 250_000, bonus: 0, priceNGN: 1_000_000, priceUSD: 666.67, label: "250,000 coins", gifting: true },
];

export interface PlatinumPlan {
  tier: PlatinumTier;
  label: string;
  /** Actual charge amount and currency — Paystack settles in NGN. */
  priceNGN: number;
  /** Display-only approximate USD equivalent, shown alongside the NGN price. */
  priceUSD: number;
  months: number;
}

/**
 * NGN is the real charge currency; USD is an approximate equivalent for display only.
 *
 * Master sprint Part A: /pricing offers only Monthly and Annual. `student` and `family` are kept
 * here (not deleted) ONLY so an account already on one of those tiers still resolves its plan
 * label and renewal length — nothing sells them any more.
 */
export const PLATINUM_PLANS: PlatinumPlan[] = [
  { tier: "monthly", label: "Monthly", priceNGN: 2000, priceUSD: 1.33, months: 1 },
  { tier: "annual", label: "Annual", priceNGN: 20000, priceUSD: 13.33, months: 12 },
  { tier: "student", label: "Student", priceNGN: 1000, priceUSD: 0.67, months: 1 },
  { tier: "family", label: "Family", priceNGN: 4500, priceUSD: 3, months: 1 },
  // Oba (lib/oba.ts): everything in Platinum, more of it, and presence. Sold beside Platinum.
  { tier: "oba_monthly", label: "Oba Monthly", priceNGN: 7500, priceUSD: 5, months: 1 },
  { tier: "oba_annual", label: "Oba Annual", priceNGN: 75000, priceUSD: 50, months: 12 },
];

/** The two tiers /pricing actually sells. */
export const PLATINUM_SELLABLE_TIERS: PlatinumTier[] = ["monthly", "annual"];

/** Cheapest naira cost of one Purchased Coin across COIN_PACKS (₦3,500 ÷ 880 ≈ ₦3.98). Anything
 * sold for both naira and coins is priced so coins are never cheaper than cash at this best rate —
 * otherwise every rational buyer converts cash to coins first, and creator pools (funded by the
 * coins' verified cost basis) shrink with it. */
export const BEST_COIN_COST_NGN = Math.min(...COIN_PACKS.map((p) => p.priceNGN / p.coins));

/** Coins needed to match a naira price at the best pack rate, rounded up to a tidy 10. */
export function coinParityPrice(priceNGN: number): number {
  return Math.ceil(priceNGN / BEST_COIN_COST_NGN / 10) * 10;
}

/** Coin price of each Platinum tier purchasable with coins: cash parity at the best pack rate
 * (₦2,000 → 510 coins; ₦20,000 → 5,030 coins). The annual plan's discount is already in its naira
 * price. Previously 200 / 1,800 coins — 56–61% cheaper than paying cash. */
export const PLATINUM_COIN_PRICES: Record<"monthly" | "annual", number> = {
  monthly: coinParityPrice(2000),
  annual: coinParityPrice(20000),
};

/** Oba with coins, at the same cash parity (₦7,500 → 1,890 coins; ₦75,000 → 18,860 coins). */
export const OBA_COIN_PRICES: Record<"oba_monthly" | "oba_annual", number> = {
  oba_monthly: coinParityPrice(7500),
  oba_annual: coinParityPrice(75000),
};

/* ---------------------------- Verification ---------------------------- */

/**
 * Master sprint Part A: only the white ("general") badge is ever sold — ₦1,000 (or its coin parity
 * price) buys 30 days, granted instantly with no application. Creator and Publisher verification
 * is FREE and granted only by admin approval of an application, so neither has a price here.
 */
export const WHITE_VERIFICATION_PRICE_NGN = 1000;
export const WHITE_VERIFICATION_PRICE_COINS = coinParityPrice(WHITE_VERIFICATION_PRICE_NGN);
export const WHITE_VERIFICATION_DAYS = 30;

/** Five coins per hour of ad-free reading; verified server-side. */
export const ADS_FREE_HOUR_PRICE = 5;

/** Sticker packs are free for everyone while the sticker library grows. Packs keep their `price`
 * so paid types can be released later: turn this off (or add a per-pack paid flag) and the coin
 * purchase path, creator share and store pricing all come back as they were. */
export const STICKERS_FREE = true;

/** What a pack costs right now, in coins. */
export function stickerPackPrice(pack: { price?: number }): number {
  if (STICKERS_FREE) return 0;
  return typeof pack.price === "number" && pack.price > 0 ? pack.price : 0;
}

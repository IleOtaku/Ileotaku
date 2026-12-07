/**
 * Gifts: animated presents anyone can send to a creator with Purchased Coins, from feed comments,
 * profiles, DMs and work pages. Pure and client-safe, so the gift sheet, the server route
 * (app/api/gifts/send) and the tests all read the same catalogue.
 *
 * Money: a gift is priced in coins only (never shown in naira). The creator earns
 * CREATOR_SHARE_BPS.gift of the NET value of the coins sent (what the sender paid, minus VAT and
 * the Paystack fee); the platform keeps the rest. Coins with no verified cost basis can't create
 * cash, exactly like tips and chapter unlocks.
 *
 * Who can be gifted: only creators with monetisation on (lib/monetization.ts: an approved creator
 * badge, a 30-day-old account, 100 followers, 100 distinct readers or viewers, good standing).
 * Anyone with coins can send.
 */

export type GiftTier = "spark" | "glow" | "blaze" | "legend" | "mythic";

export interface GiftDef {
  id: string;
  name: string;
  /** Shown big in the sheet and the animation. */
  emoji: string;
  coins: number;
  tier: GiftTier;
  /** One line for the sheet. */
  blurb: string;
  /** Background gradient for the card and the full-screen burst. */
  colors: [string, string];
}

/** About ₦4 a coin at the gifting packs, so the ladder runs ₦2,000 → ₦1,000,000. */
export const GIFTS: readonly GiftDef[] = [
  { id: "kola", name: "Kola Nut", emoji: "🌰", coins: 500, tier: "spark", blurb: "A welcome, the old way.", colors: ["#7a4b2a", "#c48a4a"] },
  { id: "puffpuff", name: "Puff-Puff", emoji: "🍩", coins: 750, tier: "spark", blurb: "Something sweet for the chapter.", colors: ["#b5651d", "#f0b45a"] },
  { id: "drum", name: "Talking Drum", emoji: "🥁", coins: 1_250, tier: "spark", blurb: "Let the whole street hear it.", colors: ["#8a3b12", "#e0803a"] },
  { id: "sakura", name: "Sakura Storm", emoji: "🌸", coins: 2_500, tier: "glow", blurb: "Petals over everything.", colors: ["#d36ba6", "#ffc2e0"] },
  { id: "gele", name: "Golden Gele", emoji: "🎀", coins: 5_000, tier: "glow", blurb: "Dressed for the owambe.", colors: ["#b8860b", "#ffd76a"] },
  { id: "fox", name: "Spirit Fox", emoji: "🦊", coins: 7_500, tier: "glow", blurb: "Nine tails of good luck.", colors: ["#d0511f", "#ffb36b"] },
  { id: "danfo", name: "Danfo Express", emoji: "🚌", coins: 12_500, tier: "blaze", blurb: "Oshodi! Full speed to the top.", colors: ["#d4a017", "#ffe066"] },
  { id: "masquerade", name: "Masquerade", emoji: "🎭", coins: 25_000, tier: "blaze", blurb: "The ancestors came to watch.", colors: ["#5b1a8a", "#c14bd6"] },
  { id: "dragon", name: "Thunder Dragon", emoji: "🐉", coins: 50_000, tier: "legend", blurb: "Lightning across the screen.", colors: ["#0f5c4d", "#3fe0b0"] },
  { id: "shrine", name: "Spirit Gate", emoji: "⛩️", coins: 87_500, tier: "legend", blurb: "A gate to another world.", colors: ["#8a1020", "#ff5a5a"] },
  { id: "skyline", name: "Lagos Skyline", emoji: "🌆", coins: 125_000, tier: "mythic", blurb: "The whole city lights up for them.", colors: ["#1b2a6b", "#ff8a3d"] },
  { id: "throne", name: "Oba's Throne", emoji: "👑", coins: 250_000, tier: "mythic", blurb: "Crown them. Everyone will know.", colors: ["#6b4a00", "#ffd700"] },
] as const;

export function giftById(id: unknown): GiftDef | null {
  return typeof id === "string" ? GIFTS.find((g) => g.id === id) ?? null : null;
}

/** Combos (×N) are for the smaller gifts only, so one tap can't spend a fortune by accident. */
export const MAX_COMBO = 99;
export const COMBO_MAX_GIFT_COINS = 2_500;
export function maxQuantity(gift: GiftDef): number {
  return gift.coins <= COMBO_MAX_GIFT_COINS ? MAX_COMBO : 1;
}

/** Gifts at or above this many coins (₦100,000) need the sender's account to be this old, which
 * blunts stolen-card cash-outs (creator earnings are also held for 30 days). */
export const BIG_GIFT_COINS = 25_000;
export const BIG_GIFT_MIN_ACCOUNT_DAYS = 7;

/** A short note can ride along with a gift. */
export const GIFT_NOTE_MAX = 120;

export type GiftContext =
  | { type: "post"; postId: string }
  | { type: "dm"; conversationId: string }
  | { type: "profile" }
  | { type: "work"; workId: string };

/** Gifter levels: everyone who sends gifts climbs, and the level shows beside their name on gift
 * comments, gift messages and the supporters list. Thresholds are total coins ever sent. */
export const GIFTER_LEVELS: readonly { level: number; coins: number; title: string }[] = [
  { level: 1, coins: 500, title: "Supporter" },
  { level: 2, coins: 2_500, title: "Fan" },
  { level: 3, coins: 10_000, title: "Patron" },
  { level: 4, coins: 25_000, title: "Benefactor" },
  { level: 5, coins: 75_000, title: "Champion" },
  { level: 6, coins: 200_000, title: "Chief" },
  { level: 7, coins: 500_000, title: "High Chief" },
  { level: 8, coins: 1_000_000, title: "Oba" },
];

export function gifterLevel(sentCoins: unknown): { level: number; title: string; next: number | null } {
  const coins = typeof sentCoins === "number" && Number.isFinite(sentCoins) ? sentCoins : 0;
  let current = { level: 0, title: "", next: GIFTER_LEVELS[0].coins as number | null };
  for (let i = 0; i < GIFTER_LEVELS.length; i++) {
    const l = GIFTER_LEVELS[i];
    if (coins >= l.coins) current = { level: l.level, title: l.title, next: GIFTER_LEVELS[i + 1]?.coins ?? null };
  }
  return current;
}

/** How loud the animation is: small gifts float up, big ones take the screen. */
export function giftIsFullScreen(gift: Pick<GiftDef, "tier" | "coins">, quantity = 1): boolean {
  return gift.tier === "legend" || gift.tier === "mythic" || gift.tier === "blaze" || gift.coins * quantity >= 10_000;
}

/** Display copy: "Sakura Storm ×3". */
export function giftLabel(gift: Pick<GiftDef, "name">, quantity = 1): string {
  return quantity > 1 ? `${gift.name} ×${quantity}` : gift.name;
}

/** The record a gift comment / DM message carries (written only by the server). */
export interface GiftStamp {
  id: string;
  name: string;
  emoji: string;
  coins: number;
  quantity: number;
  tier: GiftTier;
  toUid: string;
  gifterLevel: number;
  note?: string;
}

import type { User } from "firebase/auth";
import { addDoc, collection, doc, getDoc, setDoc } from "firebase/firestore";
import type { CoinTransaction, PlatinumTier } from "@/types";
import { checkAndAwardAchievements } from "./achievements";
import { bumpChapterUnlockCount } from "./analytics";
import { logError } from "./errorLogger";
import { db } from "./firebase";
import { getUserProfile, updateUserPrefs } from "./firestore";
import { initializePaystackPayment } from "./paystack";

/* ---------------------------- Coin packs & Platinum plans ---------------------------- */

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
}

/** NGN is the real charge currency; USD is an approximate equivalent for display only (~₦1,500/$1). */
export const COIN_PACKS: CoinPack[] = [
  { id: "pack-50", coins: 50, bonus: 0, priceNGN: 300, priceUSD: 0.2, label: "50 coins" },
  { id: "pack-130", coins: 130, bonus: 0, priceNGN: 700, priceUSD: 0.47, label: "130 coins" },
  {
    id: "pack-300",
    coins: 300,
    bonus: 30,
    priceNGN: 1500,
    priceUSD: 1,
    label: "300 + 30 coins",
    bestValue: true,
  },
  { id: "pack-800", coins: 800, bonus: 80, priceNGN: 3500, priceUSD: 2.33, label: "800 + 80 coins" },
];

export type { PlatinumTier };

export interface PlatinumPlan {
  tier: PlatinumTier;
  label: string;
  /** Actual charge amount and currency — Paystack settles in NGN. */
  priceNGN: number;
  /** Display-only approximate USD equivalent, shown alongside the NGN price. */
  priceUSD: number;
  months: number;
}

/** NGN is the real charge currency; USD is an approximate equivalent for display only (~₦1,500/$1). */
export const PLATINUM_PLANS: PlatinumPlan[] = [
  { tier: "monthly", label: "Monthly", priceNGN: 2000, priceUSD: 1.33, months: 1 },
  { tier: "annual", label: "Annual", priceNGN: 20000, priceUSD: 13.33, months: 12 },
  { tier: "student", label: "Student", priceNGN: 1000, priceUSD: 0.67, months: 1 },
  { tier: "family", label: "Family", priceNGN: 4500, priceUSD: 3, months: 1 },
];

export interface PaymentResult {
  success: boolean;
  message?: string;
}

async function addTransaction(
  uid: string,
  tx: Omit<CoinTransaction, "id" | "userId" | "createdAt">
): Promise<void> {
  await addDoc(collection(db, "users", uid, "transactions"), {
    ...tx,
    userId: uid,
    createdAt: new Date().toISOString(),
  });
}

function todayKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/* ---------------------------- Coins ---------------------------- */

/** Opens Paystack for one coin pack; on success, credits the coins and logs a transaction. */
export async function purchaseCoins(user: User, pack: CoinPack): Promise<PaymentResult> {
  let reference: string;
  try {
    const result = await initializePaystackPayment(user.email ?? "", pack.priceNGN, "NGN", {
      type: "coin_purchase",
      packId: pack.id,
      uid: user.uid,
    });
    reference = result.reference;
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : "Payment was cancelled." };
  }

  try {
    const totalCoins = pack.coins + pack.bonus;
    const profile = await getUserProfile(user.uid);
    const newBalance = (profile?.coins ?? 0) + totalCoins;

    await updateUserPrefs(user.uid, { coins: newBalance });
    await addTransaction(user.uid, {
      type: "purchase",
      amount: totalCoins,
      balanceAfter: newBalance,
      description: `Purchased ${pack.label}`,
      category: "coins",
      amountNGN: pack.priceNGN,
      paystackRef: reference,
    });

    return { success: true };
  } catch (error) {
    // The Paystack charge already succeeded at this point — a failure here means the user
    // paid but wasn't credited, which is exactly the kind of gap the error log needs to
    // surface for manual reconciliation rather than silently disappearing.
    await logError(error, { operation: "purchaseCoins", uid: user.uid, packId: pack.id, reference });
    return {
      success: false,
      message: "Payment succeeded but crediting your coins failed — contact support with reference " + reference,
    };
  }
}

/* ---------------------------- Platinum ---------------------------- */

/** Opens Paystack for one Platinum plan; on success, activates Platinum for that plan's duration. */
export async function subscribePlatinum(user: User, tier: PlatinumTier): Promise<PaymentResult> {
  const plan = PLATINUM_PLANS.find((p) => p.tier === tier);
  if (!plan) return { success: false, message: "Unknown plan." };

  let reference: string;
  try {
    const result = await initializePaystackPayment(user.email ?? "", plan.priceNGN, "NGN", {
      type: "platinum_subscription",
      tier,
      uid: user.uid,
    });
    reference = result.reference;
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : "Payment was cancelled." };
  }

  try {
    const platinumUntil = new Date();
    platinumUntil.setMonth(platinumUntil.getMonth() + plan.months);

    await updateUserPrefs(user.uid, {
      isPlatinum: true,
      platinumTier: tier,
      platinumUntil: platinumUntil.toISOString(),
    });

    const profile = await getUserProfile(user.uid);
    await addTransaction(user.uid, {
      type: "purchase",
      amount: 0,
      balanceAfter: profile?.coins ?? 0,
      description: `Subscribed to Platinum (${plan.label})`,
      category: "platinum",
      amountNGN: plan.priceNGN,
      paystackRef: reference,
    });
    if (profile) await checkAndAwardAchievements(user.uid, profile);

    return { success: true };
  } catch (error) {
    await logError(error, { operation: "subscribePlatinum", uid: user.uid, tier, reference });
    return {
      success: false,
      message: "Payment succeeded but activating Platinum failed — contact support with reference " + reference,
    };
  }
}

/** Coin price of each Platinum tier purchasable with coins. Annual is 25% off 12x the monthly
 * rate (200 × 12 = 2400; 1800 is 25% off that). */
export const PLATINUM_COIN_PRICES: Record<"monthly" | "annual", number> = {
  monthly: 200,
  annual: 1800,
};

/** Buys Platinum outright with coins instead of a Paystack charge — no payment gateway involved,
 * so this is just a balance check + deduct + activate, mirroring subscribePlatinum's activation
 * logic (isPlatinum/platinumTier/platinumUntil, an achievements check, a logged transaction) but
 * skipping straight to it since there's no external reference to wait on first. */
export async function purchasePlatinumWithCoins(
  uid: string,
  tier: "monthly" | "annual"
): Promise<PaymentResult> {
  const price = PLATINUM_COIN_PRICES[tier];
  const profile = await getUserProfile(uid);
  if (!profile) return { success: false, message: "Couldn't load your account. Please try again." };
  const balance = profile.coins ?? 0;
  if (balance < price) {
    return { success: false, message: `You need ${(price - balance).toLocaleString()} more coins for this.` };
  }

  const newBalance = balance - price;
  const platinumUntil = new Date();
  platinumUntil.setDate(platinumUntil.getDate() + (tier === "annual" ? 365 : 30));

  try {
    await updateUserPrefs(uid, {
      coins: newBalance,
      isPlatinum: true,
      platinumTier: tier,
      platinumUntil: platinumUntil.toISOString(),
    });
    await addTransaction(uid, {
      type: "spend",
      amount: -price,
      balanceAfter: newBalance,
      description: `Platinum (${tier === "annual" ? "Annual" : "Monthly"}) — paid with coins`,
      category: "platinum",
    });
    await checkAndAwardAchievements(uid, { ...profile, coins: newBalance, isPlatinum: true });
    return { success: true };
  } catch (error) {
    await logError(error, { operation: "purchasePlatinumWithCoins", uid, tier });
    return { success: false, message: "Couldn't activate Platinum. Please try again." };
  }
}

/* ---------------------------- White verification ---------------------------- */

/** Beta feedback: white (general) verification for non-Platinum accounts is a paid, recurring
 * status — 100 coins (₦1,000 by card) buys 30 more days. Platinum, Creator and Publisher verification is
 * permanent and never goes through this. */
export const WHITE_VERIFICATION_PRICE = 100;
/** Card price of the same 30 days. Coins are scaled to ~₦10 each (the same rate Platinum uses:
 * 200 coins = ₦2,000/month), so 100 coins = ₦1,000. */
export const WHITE_VERIFICATION_PRICE_NGN = 1000;
export const WHITE_VERIFICATION_DAYS = 30;

export type VerificationTierKey = "white" | "creator" | "publisher";

/** Beta feedback: "verifications should cost 1000 per month for each white verification user... 1500 for
 * creators, and 2000 for publishers." Coins at the ₦10/coin rate used everywhere else. */
export const VERIFICATION_PRICES: Record<VerificationTierKey, { ngn: number; coins: number; label: string }> = {
  white: { ngn: 1000, coins: 100, label: "Verified" },
  creator: { ngn: 1500, coins: 150, label: "Verified Creator" },
  publisher: { ngn: 2000, coins: 200, label: "Verified Publisher" },
};

export function verificationTierOf(profile: { verifiedType?: string | null; isPublisher?: boolean }): VerificationTierKey {
  if (profile.verifiedType === "publisher") return "publisher";
  if (profile.verifiedType === "creator") return "creator";
  return "white";
}

/** Whether a verification can be bought/renewed for money at all: Founder/Admin never; a Platinum or
 * Creator/Publisher badge that was granted BEFORE monthly billing (no expiry stored) stays permanent. */
export function verificationIsPermanent(profile: {
  isFounder?: boolean;
  isAdmin?: boolean;
  isPlatinum?: boolean;
  verifiedType?: string | null;
  verificationExpiresAt?: string | null;
}): boolean {
  if (profile.isFounder || profile.isAdmin) return true;
  const typed = profile.verifiedType === "creator" || profile.verifiedType === "publisher";
  if (typed) return !profile.verificationExpiresAt;
  return profile.isPlatinum === true; // Platinum members keep the plain (white) badge with no renewals
}

function extendedExpiry(profile: { verificationExpiresAt?: string | null }): string {
  const current = profile.verificationExpiresAt ? new Date(profile.verificationExpiresAt).getTime() : NaN;
  const base = Number.isFinite(current) ? Math.max(Date.now(), current) : Date.now();
  return new Date(base + WHITE_VERIFICATION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

/** Deducts the tier's coin price and extends `verificationExpiresAt` by 30 days — from the current expiry
 * if it's still in the future (renewing early stacks rather than wastes the remainder), otherwise from now.
 * The account keeps its type (white / creator / publisher). Anyone who isn't permanently verified can buy it
 * straight away — no application needed for the white tier. */
export async function purchaseWhiteVerification(uid: string): Promise<PaymentResult> {
  const profile = await getUserProfile(uid);
  if (!profile) return { success: false, message: "Couldn't load your account. Please try again." };
  if (verificationIsPermanent(profile)) {
    return { success: false, message: "Your verification is permanent — there's nothing to renew." };
  }
  const tier = verificationTierOf(profile);
  const price = VERIFICATION_PRICES[tier].coins;
  const balance = profile.coins ?? 0;
  if (balance < price) {
    return { success: false, message: `You need ${(price - balance).toLocaleString()} more coins for this.` };
  }

  const newBalance = balance - price;
  try {
    await updateUserPrefs(uid, {
      coins: newBalance,
      isVerified: true,
      verifiedType: tier === "white" ? null : tier,
      verificationExpiresAt: extendedExpiry(profile),
    });
    await addTransaction(uid, {
      type: "spend",
      amount: -price,
      balanceAfter: newBalance,
      description: "Verification (30 days)",
      category: "verification",
    });
    return { success: true };
  } catch (error) {
    await logError(error, { operation: "purchaseWhiteVerification", uid });
    return { success: false, message: "Couldn't renew your verification. Please try again." };
  }
}

/** Beta feedback: "White Verifications should be bought for 1k per month. No need for a verification
 * appeal." Same 30-day extension as the coin route, paid by card at the tier's naira price. */
export async function purchaseWhiteVerificationWithCard(user: User): Promise<PaymentResult> {
  const profile = await getUserProfile(user.uid);
  if (!profile) return { success: false, message: "Couldn't load your account. Please try again." };
  if (verificationIsPermanent(profile)) {
    return { success: false, message: "Your verification is permanent — there's nothing to buy." };
  }
  const tier = verificationTierOf(profile);
  const priceNGN = VERIFICATION_PRICES[tier].ngn;
  let reference: string;
  try {
    const result = await initializePaystackPayment(user.email ?? "", priceNGN, "NGN", {
      type: "verification",
      tier,
      uid: user.uid,
    });
    reference = result.reference;
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : "Payment was cancelled." };
  }
  try {
    await updateUserPrefs(user.uid, {
      isVerified: true,
      verifiedType: tier === "white" ? null : tier,
      verificationExpiresAt: extendedExpiry(profile),
    });
    await addTransaction(user.uid, {
      type: "purchase",
      amount: 0,
      balanceAfter: profile.coins ?? 0,
      description: "Verification (30 days)",
      category: "verification",
      amountNGN: priceNGN,
      paystackRef: reference,
    });
    return { success: true };
  } catch (error) {
    await logError(error, { operation: "purchaseWhiteVerificationWithCard", uid: user.uid, reference });
    return { success: false, message: "Payment succeeded but activating verification failed — contact support with reference " + reference };
  }
}

/* ---------------------------- Hourly Platinum ---------------------------- */

/** Beta feedback: "there's also time based platinum... 1hr is 200 naira, maximum allowed hours per
 * week is 5 hours." Coins at the same ₦10/coin rate as everything else (200 coins = ₦2,000/month). */
export const PLATINUM_HOUR_PRICE_NGN = 200;
export const PLATINUM_HOUR_COIN_PRICE = 20;
export const PLATINUM_MAX_HOURS_PER_WEEK = 5;

/** The Monday (UTC) of the week containing `date`, as YYYY-MM-DD — the key the weekly cap resets on. */
export function weekStartKey(date: Date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export function platinumHoursLeftThisWeek(profile: { platinumHours?: { week: string; hours: number } } | null | undefined): number {
  const used = profile?.platinumHours?.week === weekStartKey() ? profile.platinumHours.hours : 0;
  return Math.max(0, PLATINUM_MAX_HOURS_PER_WEEK - used);
}

/** Buys `hours` of Platinum (by card or coins). Stacks onto a running hourly window; refuses if
 * the account already has a real Platinum plan or would go over 5 hours this week. */
export async function purchasePlatinumHours(user: User, hours: number, method: "card" | "coins"): Promise<PaymentResult> {
  if (!Number.isInteger(hours) || hours < 1) return { success: false, message: "Pick how many hours you want." };
  const profile = await getUserProfile(user.uid);
  if (!profile) return { success: false, message: "Couldn't load your account. Please try again." };

  const stillPlatinum = profile.isPlatinum && (!profile.platinumUntil || new Date(profile.platinumUntil).getTime() > Date.now());
  if (stillPlatinum && profile.platinumTier !== "hourly") {
    return { success: false, message: "You already have Platinum — no need to buy hours." };
  }
  const left = platinumHoursLeftThisWeek(profile);
  if (hours > left) {
    return {
      success: false,
      message:
        left === 0
          ? "You've used all 5 Platinum hours for this week — it resets on Monday."
          : `You can only buy ${left} more hour${left === 1 ? "" : "s"} this week.`,
    };
  }

  let reference: string | undefined;
  let newBalance = profile.coins ?? 0;
  if (method === "coins") {
    const cost = hours * PLATINUM_HOUR_COIN_PRICE;
    if (newBalance < cost) return { success: false, message: `Not enough coins — you need ${cost}.` };
    newBalance -= cost;
  } else {
    try {
      const result = await initializePaystackPayment(user.email ?? "", hours * PLATINUM_HOUR_PRICE_NGN, "NGN", {
        type: "platinum_hours",
        hours,
        uid: user.uid,
      });
      reference = result.reference;
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : "Payment was cancelled." };
    }
  }

  try {
    const week = weekStartKey();
    const usedBefore = profile.platinumHours?.week === week ? profile.platinumHours.hours : 0;
    const currentUntil = stillPlatinum && profile.platinumUntil ? new Date(profile.platinumUntil).getTime() : 0;
    const until = new Date(Math.max(Date.now(), currentUntil) + hours * 60 * 60 * 1000).toISOString();
    await updateUserPrefs(user.uid, {
      isPlatinum: true,
      platinumTier: "hourly",
      platinumUntil: until,
      platinumHours: { week, hours: usedBefore + hours },
      ...(method === "coins" ? { coins: newBalance } : {}),
    });
    await addTransaction(user.uid, {
      type: method === "coins" ? "spend" : "purchase",
      amount: method === "coins" ? -(hours * PLATINUM_HOUR_COIN_PRICE) : 0,
      balanceAfter: newBalance,
      description: `Platinum for ${hours} hour${hours === 1 ? "" : "s"}`,
      category: "platinum",
      ...(method === "card" ? { amountNGN: hours * PLATINUM_HOUR_PRICE_NGN, paystackRef: reference } : {}),
    });
    return { success: true };
  } catch (error) {
    await logError(error, { operation: "purchasePlatinumHours", uid: user.uid, hours, method, reference });
    return {
      success: false,
      message: reference
        ? "Payment succeeded but activating Platinum failed — contact support with reference " + reference
        : "Couldn't activate Platinum. Please try again.",
    };
  }
}

/* ---------------------------- Tipping ---------------------------- */

/** Deducts `coins` from the sender and credits 65% of it to the creator, logging both sides. */
/** Error log bug: "Missing or insufficient permissions" on tipCreator, every single time — the
 * old version credited the RECIPIENT's balance with a plain client-side write executed under the
 * SENDER's own auth, which firestore.rules' users/{uid} rule (rightly) never allows. Moved the
 * cross-user part of the tip to app/api/tip-creator/route.ts, a trusted server-side function
 * (verifying the caller's real identity via their Firebase ID token, so nobody can tip "as"
 * someone else) — the only safe way to credit another account's coin balance without opening up
 * a client-writable rule that any signed-in user could abuse to set anyone's balance directly.
 * Still does the balance pre-check client-side first, purely for fast UX feedback before making
 * the request; the server route re-validates it for real inside its transaction. */
export async function tipCreator(
  user: User,
  toCreatorId: string,
  coins: number,
  mangaId?: string,
  postId?: string
): Promise<PaymentResult> {
  if (coins <= 0) {
    return { success: false, message: "Enter a tip amount first." };
  }
  if (user.uid === toCreatorId) {
    return { success: false, message: "You can't tip yourself." };
  }

  const sender = await getUserProfile(user.uid);
  if (!sender || (sender.coins ?? 0) < coins) {
    return { success: false, message: "Not enough coins for this tip." };
  }

  try {
    const idToken = await user.getIdToken();
    const res = await fetch("/api/tip-creator", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken, toCreatorId, coins, mangaId, postId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      return { success: false, message: data.message ?? "Couldn't complete the tip. Please try again." };
    }
    return { success: true };
  } catch (error) {
    await logError(error, { operation: "tipCreator", fromUserId: user.uid, toCreatorId, coins });
    return { success: false, message: "Couldn't complete the tip. Please try again." };
  }
}

/* ---------------------------- Daily roulette ---------------------------- */

/** The 8 wheel segments, clockwise from the top (index 0), in lockstep with CoinRoulette's own
 * SEGMENT_COLORS — shared here (rather than only in the component) so the backend award and the
 * wheel's visual landing spot can never drift apart: spinRoulette() below picks a segment INDEX,
 * not a free-floating amount, and the component animates to that exact index. */
export const ROULETTE_SEGMENT_VALUES = [0.5, 1, 0.5, 2, 0.5, 4, 1, 2] as const;

export interface RouletteResult {
  status: "spun" | "already_spun";
  coins?: number;
  balance?: number;
  /** Which of ROULETTE_SEGMENT_VALUES was won — the wheel animates to land exactly here. */
  segmentIndex?: number;
}

/** Once-per-day spin: a uniform-random segment (mostly-small-value segments outnumber the rare
 * 4-coin one 7:1 simply because there are more of them, matching this feature's original
 * "mostly 0.5-2, rarely up to 4" weighting without needing a separate probability table that
 * could fall out of sync with the segments actually drawn on the wheel). */
export async function spinRoulette(user: User): Promise<RouletteResult> {
  const profile = await getUserProfile(user.uid);
  const today = todayKey();

  if (profile?.lastRouletteSpin === today) {
    return { status: "already_spun" };
  }

  const segmentIndex = Math.floor(Math.random() * ROULETTE_SEGMENT_VALUES.length);
  const coinsWon = ROULETTE_SEGMENT_VALUES[segmentIndex];
  const newBalance = Math.round(((profile?.coins ?? 0) + coinsWon) * 10) / 10;

  await updateUserPrefs(user.uid, { coins: newBalance, lastRouletteSpin: today });
  await addTransaction(user.uid, {
    type: "reward",
    amount: coinsWon,
    balanceAfter: newBalance,
    description: "Daily roulette spin",
  });

  return { status: "spun", coins: coinsWon, balance: newBalance, segmentIndex };
}

/* ---------------------------- Reading streak ---------------------------- */

export interface StreakResult {
  streakCount: number;
  bonusAwarded: number;
  alreadyClaimedToday: boolean;
}

/** Marks today as read; extends the streak if yesterday was also read, else restarts it at 1. */
export async function claimStreak(user: User): Promise<StreakResult> {
  const profile = await getUserProfile(user.uid);
  const today = todayKey();
  const streakDays = profile?.streakDays ?? [];

  if (streakDays.includes(today)) {
    return { streakCount: streakDays.length, bonusAwarded: 0, alreadyClaimedToday: true };
  }

  const yesterday = todayKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const wasConsecutive = streakDays.includes(yesterday);
  const updatedDays = wasConsecutive ? [...streakDays, today] : [today];
  const streakCount = updatedDays.length;

  let bonusAwarded = 0;
  if (streakCount === 7) bonusAwarded = 10;
  else if (streakCount === 30) bonusAwarded = 50;

  const newBalance = (profile?.coins ?? 0) + bonusAwarded;

  await updateUserPrefs(user.uid, {
    streakDays: updatedDays,
    ...(bonusAwarded > 0 ? { coins: newBalance } : {}),
  });

  if (bonusAwarded > 0) {
    await addTransaction(user.uid, {
      type: "reward",
      amount: bonusAwarded,
      balanceAfter: newBalance,
      description: `${streakCount}-day streak bonus`,
    });
  }

  if (profile) {
    await checkAndAwardAchievements(user.uid, { ...profile, streakDays: updatedDays });
  }

  return { streakCount, bonusAwarded, alreadyClaimedToday: false };
}

/* ---------------------------- Coin-gated chapters ---------------------------- */

export async function isChapterUnlocked(uid: string, chapterId: string): Promise<boolean> {
  const snap = await getDoc(doc(db, "users", uid, "unlocked", chapterId));
  return snap.exists();
}

/** Deducts `price` coins and records the chapter as unlocked for this user. */
export async function purchaseChapterWithCoins(
  user: User,
  mangaId: string,
  chapterId: string,
  price: number
): Promise<PaymentResult> {
  const profile = await getUserProfile(user.uid);
  if (!profile || (profile.coins ?? 0) < price) {
    return { success: false, message: "Not enough coins to unlock this chapter." };
  }

  const newBalance = profile.coins - price;
  try {
    await updateUserPrefs(user.uid, { coins: newBalance });
    await setDoc(doc(db, "users", user.uid, "unlocked", chapterId), {
      mangaId,
      chapterId,
      unlockedAt: new Date().toISOString(),
    });

    await addTransaction(user.uid, {
      type: "spend",
      amount: -price,
      balanceAfter: newBalance,
      description: "Unlocked a chapter with coins",
      category: "chapter_unlock",
      relatedMangaId: mangaId,
      relatedChapterId: chapterId,
    });
    bumpChapterUnlockCount(mangaId, chapterId);

    return { success: true };
  } catch (error) {
    await logError(error, { operation: "purchaseChapterWithCoins", uid: user.uid, mangaId, chapterId });
    return { success: false, message: "Couldn't unlock this chapter. Please try again." };
  }
}

/* ---------------------------- Coins-for-ad-free-time ---------------------------- */

/** Beta feedback: "Allow free users to buy 1hr ads free with coins." Extends any existing
 * ads-free window rather than always restarting it from now — buying another hour while one is
 * already running should stack, not waste the remainder. See lib/ads.ts's isAdsFree, which every
 * ad component checks instead of `isPlatinum` directly so this actually suppresses ads. */
export const ADS_FREE_HOUR_PRICE = 5;

export async function purchaseAdsFreeHour(user: User): Promise<PaymentResult> {
  const profile = await getUserProfile(user.uid);
  if (!profile || (profile.coins ?? 0) < ADS_FREE_HOUR_PRICE) {
    return { success: false, message: `Not enough coins — you need ${ADS_FREE_HOUR_PRICE}.` };
  }
  if (profile.isPlatinum) {
    return { success: false, message: "You're Platinum — you already never see ads." };
  }

  const now = Date.now();
  const currentUntil = profile.adsFreeUntil ? new Date(profile.adsFreeUntil).getTime() : 0;
  const newUntil = new Date(Math.max(now, currentUntil) + 60 * 60 * 1000).toISOString();
  const newBalance = profile.coins - ADS_FREE_HOUR_PRICE;

  try {
    await updateUserPrefs(user.uid, { coins: newBalance, adsFreeUntil: newUntil });
    await addTransaction(user.uid, {
      type: "spend",
      amount: -ADS_FREE_HOUR_PRICE,
      balanceAfter: newBalance,
      description: "Bought 1 hour ad-free",
      category: "ads_free",
    });
    return { success: true };
  } catch (error) {
    await logError(error, { operation: "purchaseAdsFreeHour", uid: user.uid });
    return { success: false, message: "Couldn't complete that purchase. Please try again." };
  }
}

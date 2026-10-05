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

// Prices live in lib/catalog.ts — a pure module the SERVER payment routes import too, so the
// amount Paystack charged can be validated against the same number the UI quoted. Imported for
// local use AND re-exported, so every existing importer keeps working against one source of truth.
import { PLATINUM_PLANS, WHITE_VERIFICATION_PRICE_NGN, type CoinPack } from "./catalog";

export {
  COIN_PACKS,
  PLATINUM_COIN_PRICES,
  PLATINUM_PLANS,
  PLATINUM_SELLABLE_TIERS,
  WHITE_VERIFICATION_DAYS,
  WHITE_VERIFICATION_PRICE_COINS,
  WHITE_VERIFICATION_PRICE_NGN,
} from "./catalog";
export type { CoinPack, PlatinumPlan } from "./catalog";
export type { PlatinumTier };

/**
 * Hands a completed Paystack reference to app/api/paystack/settle, which is the only thing that
 * may actually grant it. See that route's doc comment for why crediting can't happen here: the
 * client has no way to prove a charge succeeded, and until this existed every card flow credited
 * itself the moment the popup closed, paid or not.
 */
async function settlePaystackCharge(user: User, reference: string): Promise<PaymentResult> {
  try {
    const idToken = await user.getIdToken();
    const res = await fetch("/api/paystack/settle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken, reference }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      return {
        success: false,
        message: data.message ?? "Payment couldn't be verified — contact support with reference " + reference,
      };
    }
    return { success: true };
  } catch (error) {
    await logError(error, { operation: "settlePaystackCharge", uid: user.uid, reference });
    return {
      success: false,
      message: "Payment went through but confirming it failed — contact support with reference " + reference,
    };
  }
}

/** Buys Platinum or the white badge with coins via app/api/entitlements/coins (server-side, so
 * the entitlement fields can stay unwritable from the client). */
async function purchaseWithCoins(
  user: User,
  body: { item: "platinum"; tier: "monthly" | "annual" } | { item: "verification" }
): Promise<PaymentResult> {
  try {
    const idToken = await user.getIdToken();
    const res = await fetch("/api/entitlements/coins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken, ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      return { success: false, message: data.message ?? "Couldn't complete that purchase." };
    }
    return { success: true };
  } catch (error) {
    await logError(error, { operation: "purchaseWithCoins", uid: user.uid, body });
    return { success: false, message: "Couldn't complete that purchase. Please try again." };
  }
}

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

/** Opens Paystack for one coin pack, then has the server verify the charge and credit the coins. */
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

  return settlePaystackCharge(user, reference);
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

  const settled = await settlePaystackCharge(user, reference);
  if (settled.success) {
    // Achievements are a client-side read of the now-updated profile; a failure here is cosmetic
    // and must never make a settled payment look failed.
    const profile = await getUserProfile(user.uid);
    if (profile) await checkAndAwardAchievements(user.uid, profile).catch(() => {});
  }
  return settled;
}

/** Buys Platinum outright with coins. The spend + activation happen server-side (see
 * app/api/entitlements/coins) so `isPlatinum`/`platinumUntil` can stay unwritable from the
 * client — this used to deduct and activate straight from the browser. */
export async function purchasePlatinumWithCoins(
  user: User,
  tier: "monthly" | "annual"
): Promise<PaymentResult> {
  const result = await purchaseWithCoins(user, { item: "platinum", tier });
  if (result.success) {
    const profile = await getUserProfile(user.uid);
    if (profile) await checkAndAwardAchievements(user.uid, profile).catch(() => {});
  }
  return result;
}

/* ---------------------------- White verification ---------------------------- */

/**
 * Master sprint Part A — the verification overhaul.
 *
 * Only the WHITE ("general") badge is sold: ₦1,000 or 100 coins buys 30 days, granted instantly
 * with no application. Creator (blue) and Publisher (purple) verification is FREE and granted
 * only by admin approval of an application, so the old per-tier price table
 * (VERIFICATION_PRICES: white ₦1,000 / creator ₦1,500 / publisher ₦2,000) and the renewal and
 * expiry machinery around those two tiers are gone entirely — a creator/publisher badge is
 * permanent once granted.
 *
 * Prices themselves live in lib/catalog.ts so the server routes validate against the same values.
 */

/** Whether this account's badge can be bought or renewed at all. Founder/Admin badges are
 * intrinsic; a Creator/Publisher badge is now permanent by definition; Platinum members keep the
 * white badge for as long as they're Platinum, with nothing to renew. */
export function verificationIsPermanent(profile: {
  isFounder?: boolean;
  isAdmin?: boolean;
  isPlatinum?: boolean;
  verifiedType?: string | null;
}): boolean {
  if (profile.isFounder || profile.isAdmin) return true;
  if (profile.verifiedType === "creator" || profile.verifiedType === "publisher") return true;
  return profile.isPlatinum === true;
}

/** Buys/renews 30 days of the white badge with coins. Spending and granting both happen in
 * app/api/entitlements/coins so the client never writes its own verification fields. */
export async function purchaseWhiteVerification(user: User): Promise<PaymentResult> {
  const profile = await getUserProfile(user.uid);
  if (!profile) return { success: false, message: "Couldn't load your account. Please try again." };
  if (verificationIsPermanent(profile)) {
    return { success: false, message: "Your verification is permanent — there's nothing to renew." };
  }
  return purchaseWithCoins(user, { item: "verification" });
}

/** Same 30 days, paid by card. The charge is verified and granted by app/api/paystack/settle. */
export async function purchaseWhiteVerificationWithCard(user: User): Promise<PaymentResult> {
  const profile = await getUserProfile(user.uid);
  if (!profile) return { success: false, message: "Couldn't load your account. Please try again." };
  if (verificationIsPermanent(profile)) {
    return { success: false, message: "Your verification is permanent — there's nothing to buy." };
  }
  let reference: string;
  try {
    const result = await initializePaystackPayment(user.email ?? "", WHITE_VERIFICATION_PRICE_NGN, "NGN", {
      type: "verification",
      tier: "white",
      uid: user.uid,
    });
    reference = result.reference;
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : "Payment was cancelled." };
  }
  return settlePaystackCharge(user, reference);
}

/* ---------------------------- Hourly Platinum (removed) ---------------------------- */

// Master sprint Part A: hourly Platinum (₦200/20 coins per hour, capped at 5 hours a week) is
// gone — PLATINUM_HOUR_PRICE_NGN / PLATINUM_HOUR_COIN_PRICE / PLATINUM_MAX_HOURS_PER_WEEK,
// weekStartKey(), platinumHoursLeftThisWeek() and purchasePlatinumHours() along with it, plus the
// PlatinumHours pricing card. No new hourly time can be bought.
//
// Deliberately NOT removed: enforcePlatinumExpiry() in lib/verification.ts, which flips
// `isPlatinum` back off once a `platinumTier: "hourly"` window runs out. Anyone still holding
// hourly time keeps it until it expires naturally, which is exactly what that function does.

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

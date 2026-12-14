import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { bumpChapterUnlockCount } from "./analytics";
import { logError } from "./errorLogger";
import { auth, db } from "./firebase";
import { getUserProfile } from "./firestore";
import { getPublishedSeries } from "./publishedSeries";
import { chapterPrice, isLicensedWork } from "./chapterPricing";
import { earlyAccessUntilMs, inEarlyAccess, platinumActiveNow } from "./earlyAccess";
import type { UserProfile } from "@/types";

const MANGA_STATS = "mangaStats";


export type EngagementTier = "low" | "medium" | "high" | "viral";

/** Coin cost to unlock one chapter beyond the free ones, by engagement tier. The medium tier is
 * normally an ad-gated unlock; `medium` here is the coin ALTERNATIVE to watching the ad. */
export const CHAPTER_COIN_PRICES = { medium: 3, high: 8, viral: 15 } as const;

export interface MangaStats {
  totalReads: number;
  engagementTier: EngagementTier;
  source?: string;
}

/** Checked highest-first so a read count is classified by the topmost threshold it clears. */
const TIER_THRESHOLDS: { tier: EngagementTier; min: number }[] = [
  { tier: "viral", min: 10000 },
  { tier: "high", min: 1000 },
  { tier: "medium", min: 100 },
  { tier: "low", min: 0 },
];

/** Pure classification — no I/O — so trackMangaRead() can compute a fresh tier from a read count
 * it already has in hand without a second round-trip to Firestore. */
export function tierForReads(totalReads: number): EngagementTier {
  for (const { tier, min } of TIER_THRESHOLDS) {
    if (totalReads >= min) return tier;
  }
  return "low";
}

function toStats(data: Record<string, unknown> | undefined): MangaStats {
  const totalReads = (data?.totalReads as number) ?? 0;
  return {
    totalReads,
    // Trust a stored `engagementTier` if present (cheaper than recomputing on every read), but
    // fall back to deriving it from `totalReads` for any doc written before this field existed.
    engagementTier: (data?.engagementTier as EngagementTier | undefined) ?? tierForReads(totalReads),
    source: data?.source as string | undefined,
  };
}

/** Fetches one manga's engagement stats. Returns "low"-equivalent zeros (not null) for a manga
 * with no `mangaStats` doc yet, since an untracked title has by definition had no reads and
 * should behave exactly like a real low-engagement one everywhere this is consulted. */
export async function getMangaStats(mangaId: string): Promise<MangaStats> {
  try {
    const snap = await getDoc(doc(db, MANGA_STATS, mangaId));
    return snap.exists() ? toStats(snap.data()) : { totalReads: 0, engagementTier: "low" };
  } catch (error) {
    await logError(error, { operation: "contentLocking.getMangaStats", mangaId });
    return { totalReads: 0, engagementTier: "low" };
  }
}

/** Fetches stats for several titles at once (e.g. to filter an Explore grid) — plain
 * `Promise.all` over individual reads rather than a `documentId() in [...]` query, since callers
 * here only ever need a handful of ids (a page of cards), not the 30-id batch a real `in` query
 * would justify. */
export async function getMangaStatsBatch(mangaIds: string[]): Promise<Record<string, MangaStats>> {
  const entries = await Promise.all(mangaIds.map(async (id) => [id, await getMangaStats(id)] as const));
  return Object.fromEntries(entries);
}

/** mangaIds whose stored `engagementTier` is one of `tiers`, newest-stats-doc-first is not
 * guaranteed (Firestore's `in` query has no implicit order) — used by Explore's Platinum
 * Exclusives rail (high/viral) and could equally power a "Free to Read"-style live query. */
export async function getMangaIdsByTier(tiers: EngagementTier[], count = 6): Promise<string[]> {
  if (tiers.length === 0) return [];
  try {
    const q = query(collection(db, MANGA_STATS), where("engagementTier", "in", tiers), limit(count));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.id);
  } catch (error) {
    await logError(error, { operation: "contentLocking.getMangaIdsByTier", tiers });
    return [];
  }
}

/** Reads `totalReads` from `mangaStats/{mangaId}` and classifies it into a tier. A title with no
 * stats doc yet (nobody has read it through the tracked flow) is "low", the same tier a real
 * sub-100-read title gets — both mean "no lock beyond the free chapters". */
export async function getEngagementTier(mangaId: string): Promise<EngagementTier> {
  const stats = await getMangaStats(mangaId);
  return stats.engagementTier;
}

export type LockReason = "free" | "platinum" | "creator" | "coins" | "early";

export interface LockConfig {
  locked: boolean;
  reason: LockReason;
  /** Set when `reason === "coins"`: the creator's price for this chapter. */
  coinPrice?: number;
  /** Set when `reason === "early"`: when the chapter opens to everyone (ms). */
  earlyAccessUntil?: number;
}

/**
 * The single source of truth for whether one chapter of one manga is locked, and why. Checked in
 * this exact order (each one short-circuits the rest):
 *   1. Founders and admins (complimentary Platinum) never see a lock. Paying Platinum members do,
 *      and can unlock with their monthly Platinum credits (unlockChapter with method "credits").
 *   2. Creator-uploaded and African-original content ("creator"/"african" sources) is priced
 *      per-chapter by its own author (Sprint 9f's Add Chapter flow) rather than by engagement
 *      tier — `creatorChapterCoinPrice` is that chapter's own coinPrice field, 0 for a free one.
 *   3. The first 7 chapters of everything else are always free, regardless of tier.
 *   4. Everything remaining is an imported title beyond its free chapters: low engagement stays
 *      free, medium requires watching an ad, high/viral require coins (viral costs more, since
 *      it's also the content readers are most likely to already want badly enough to pay for).
 */
export async function getLockConfig(
  mangaId: string,
  chapterIndex: number,
  source: string | undefined,
  userProfile: Pick<UserProfile, "isPlatinum"> | null | undefined,
  creatorChapterCoinPrice?: number,
  /** The chapter's earlyAccessUntil (lib/earlyAccess.ts). */
  earlyAccessUntil?: unknown,
): Promise<LockConfig> {
  // Founder/admin Platinum is complimentary and unlimited. Paying Platinum members see the lock
  // like everyone else, with the option to unlock using their monthly Platinum credits.
  const premium = userProfile as (Pick<UserProfile, "isPlatinum"> & Partial<Pick<UserProfile, "platinumUntil" | "isFounder" | "isAdmin">>) | null | undefined;
  if (premium?.isFounder || premium?.isAdmin)
    return { locked: false, reason: "platinum" };
  if (source === "creator" || source === "african") {
    // Chapter prices are NOT authoritative: author verification can be revoked
    // after a chapter is published. Always check the live user document.
    if (chapterIndex < 5 && !inEarlyAccess({ earlyAccessUntil })) return { locked: false, reason: "creator" };
    const series = await getPublishedSeries(mangaId);
    if (!series) return { locked: false, reason: "creator" };
    // Licensed/public-domain works: an admin-set fixed price, no author involved.
    if (isLicensedWork(series)) {
      const price = chapterPrice(series, { chapterNumber: chapterIndex + 1 }, null);
      return price > 0 ? { locked: true, reason: "coins", coinPrice: price } : { locked: false, reason: "creator" };
    }
    if (!series.authorId) return { locked: false, reason: "creator" };
    // Platinum early access comes before the price: non-members wait, whatever it costs.
    const viewer = userProfile as (UserProfile & { uid?: string }) | null | undefined;
    if (inEarlyAccess({ earlyAccessUntil }) && !platinumActiveNow(viewer) && viewer?.uid !== series.authorId)
      return { locked: true, reason: "early", earlyAccessUntil: earlyAccessUntilMs(earlyAccessUntil) };
    const author = await getUserProfile(series.authorId);
    if (chapterIndex < 5) return { locked: false, reason: "creator" };
    // The series' pricing mode (free / one fixed price / per chapter) decides, as on the server.
    const price = chapterPrice(series, { chapterNumber: chapterIndex + 1, coinPrice: creatorChapterCoinPrice ?? 0 }, author);
    return price > 0 ? { locked: true, reason: "coins", coinPrice: price } : { locked: false, reason: "creator" };
  }
  // Every catalogue title is creator-published now; anything else (classics, open-licence
  // works) is free. Nothing is ever unlocked with fake ad views — only Purchased Coins or Platinum.
  return { locked: false, reason: "free" };
}

export interface UnlockResult {
  success: boolean;
  message?: string;
  /** Platinum credits: spent on this unlock, and what's left this month. */
  creditsUsed?: number;
  creditsLeft?: number;
  creditAllowance?: number;
  balance?: number;
  purchasedBalance?: number;
  paidCoins?: number;
  alreadyUnlocked?: boolean;
}

/** The server checks real chapter price, live verification and identity inside one
 * transaction. Never trust a user-supplied chapter price or mutate balances in the browser.
 */
export async function unlockChapterWithCoins(
  uid: string,
  mangaId: string,
  chapterId: string,
  _coinPrice: number,
  method: "coins" | "credits" = "coins"
): Promise<UnlockResult> {
  const rawChapterId = chapterId.startsWith(`creator:${mangaId}:`)
    ? chapterId.slice(`creator:${mangaId}:`.length) : chapterId;
  try {
    const current = auth.currentUser;
    if (!current || current.uid !== uid) {
      return { success: false, message: "Please sign in again." };
    }
    const token = await current.getIdToken();
    const response = await fetch("/api/chapters/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ workId: mangaId, chapterId: rawChapterId, method }),
    });
    const result = await response.json() as UnlockResult;
    if (!response.ok || !result.success) return {
      success: false, message: result.message ?? "Couldn't unlock this chapter.",
    };
    if (!result.alreadyUnlocked && result.paidCoins) bumpChapterUnlockCount(mangaId, rawChapterId);
    return result;
  } catch (error) {
    await logError(error, { operation: "contentLocking.unlockChapterWithCoins", uid, mangaId, chapterId });
    return { success: false, message: "Couldn't unlock this chapter. Please try again." };
  }
}

/** Whether `chapterId` has already been unlocked for this user, by any means (ad, coins, or the
 * pre-Sprint-9c purchaseChapterWithCoins flow — all three write to the same
 * users/{uid}/unlocked/{chapterId} document, so unlocking via one counts for all). */
export async function isChapterUnlocked(uid: string, chapterId: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, "users", uid, "unlocked", chapterId));
    return snap.exists();
  } catch (error) {
    await logError(error, { operation: "contentLocking.isChapterUnlocked", uid, chapterId });
    return false;
  }
}

/** Fire-and-forget read counter, called once per successfully-loaded chapter of an imported
 * title. Creates the stats doc on a title's first tracked read; otherwise atomically increments
 * `totalReads` and, in the same write, recomputes `engagementTier` from the *pre-increment*
 * count (the increment itself needs no round-trip to confirm, so recomputing from `current + 1`
 * here — rather than reading the post-increment value back — avoids one extra request per read
 * at the cost of the tier occasionally lagging by one read under concurrent traffic, which is
 * immaterial for a tier that only changes behavior at 100/1000/10000-read boundaries). Never
 * throws into the UI — a missed read count is a lost analytics point, not a broken page. */
export async function trackMangaRead(mangaId: string, source?: string): Promise<void> {
  try {
    const ref = doc(db, MANGA_STATS, mangaId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        totalReads: 1,
        engagementTier: tierForReads(1),
        ...(source ? { source } : {}),
        updatedAt: new Date().toISOString(),
      });
      return;
    }
    const current = (snap.data().totalReads as number) ?? 0;
    await updateDoc(ref, {
      totalReads: increment(1),
      engagementTier: tierForReads(current + 1),
      ...(source ? { source } : {}),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    await logError(error, { operation: "contentLocking.trackMangaRead", mangaId, source });
  }
}

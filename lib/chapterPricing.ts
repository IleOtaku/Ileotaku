import type { UserProfile } from "@/types";

/** Published chapter prices: 0 (free), or 1–15 coins for eligible verified authors. */
export const FREE_CREATOR_CHAPTERS = 5;
export const MAX_CREATOR_CHAPTER_PRICE = 15;
export const MIN_PAID_CHAPTER_PRICE = 1;

/** White paid verification NEVER confers paid-chapter publishing privileges. */
export function canPriceChapters(user: Pick<UserProfile, "isFounder" | "isAdmin" | "isVerified" | "verifiedType"> | null | undefined): boolean {
  return !!user && (user.isFounder === true || user.isAdmin === true ||
    (user.isVerified === true && (user.verifiedType === "creator" || user.verifiedType === "publisher")));
}

/** Fail free on a missing or revoked creator badge; never charge for chapters 1–5. */
export function effectiveCreatorChapterPrice(chapterNumber: number, storedPrice: number, author: Pick<UserProfile, "isFounder" | "isAdmin" | "isVerified" | "verifiedType"> | null | undefined): number {
  if (!Number.isInteger(chapterNumber) || chapterNumber <= FREE_CREATOR_CHAPTERS || !canPriceChapters(author)) return 0;
  if (!Number.isInteger(storedPrice) || storedPrice < MIN_PAID_CHAPTER_PRICE || storedPrice > MAX_CREATOR_CHAPTER_PRICE) return 0;
  return storedPrice;
}

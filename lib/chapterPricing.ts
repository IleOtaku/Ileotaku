import type { UserProfile } from "@/types";
import { hasCreatorBadge, isStaffCreator, monetizationActive } from "./monetization";

/** Published chapter prices: 0 (free), or 1–15 coins for monetised, verified authors. */
export const FREE_CREATOR_CHAPTERS = 5;
export const MAX_CREATOR_CHAPTER_PRICE = 15;
export const MIN_PAID_CHAPTER_PRICE = 1;

type PricingUser = Pick<UserProfile, "isFounder" | "isAdmin" | "isVerified" | "verifiedType" | "isCreator" | "isPublisher" | "isBanned" | "creatorAccessRevoked" | "monetized">;

/** An approved creator/publisher badge AND monetisation (lib/monetization.ts). White paid
 * verification NEVER confers paid-chapter publishing privileges. On the server, pass the profile
 * through withMonetizationRecord() so `monetized` comes from the server's record. */
export function canPriceChapters(user: PricingUser | null | undefined): boolean {
  return !!user && (isStaffCreator(user) || (hasCreatorBadge(user) && monetizationActive(user)));
}

/** Fail free on a missing or revoked badge or monetisation; never charge for chapters 1–5. */
export function effectiveCreatorChapterPrice(chapterNumber: number, storedPrice: number, author: PricingUser | null | undefined): number {
  if (!Number.isInteger(chapterNumber) || chapterNumber <= FREE_CREATOR_CHAPTERS || !canPriceChapters(author)) return 0;
  if (!Number.isInteger(storedPrice) || storedPrice < MIN_PAID_CHAPTER_PRICE || storedPrice > MAX_CREATOR_CHAPTER_PRICE) return 0;
  return storedPrice;
}

/** What one chapter of a work costs, under the work's pricing mode. 0 = free. */
export function chapterPrice(
  work: { isClassic?: unknown; source?: unknown; pricingMode?: unknown; fixedChapterPrice?: unknown },
  chapter: { chapterNumber?: unknown; coinPrice?: unknown },
  author: PricingUser | null | undefined,
): number {
  if (work.isClassic === true || work.source === "public_domain" || work.source === "open_license" || work.pricingMode === "free") return 0;
  const stored = work.pricingMode === "fixed" ? work.fixedChapterPrice : chapter.coinPrice;
  return effectiveCreatorChapterPrice(chapter.chapterNumber as number, stored as number, author);
}

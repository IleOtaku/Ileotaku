import type { UserProfile } from "@/types";
import { hasCreatorBadge, isStaffCreator, monetizationActive } from "./monetization";

/** Published chapter prices: 0 (free), or 1–15 coins for monetised, verified authors (or, for
 * licensed/public-domain works, an admin-set fixed price). */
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

type LicensedFields = { isClassic?: unknown; source?: unknown; license?: unknown };

/** Public-domain classics and openly licensed imports: nobody on Ileotaku wrote them, so only
 * editor admins price them and what readers pay stays with the platform (no creator share). */
export function isLicensedWork(work: LicensedFields): boolean {
  return work.isClassic === true || work.source === "public_domain" || work.source === "open_license";
}

/** Whether we may charge for a licensed work. Public domain may be sold. Open-licensed works need
 * a stated licence, and Creative Commons NonCommercial (BY-NC, BY-NC-SA, BY-NC-ND) forbids selling. */
export function licenceAllowsSale(work: LicensedFields): boolean {
  const licence = typeof work.license === "string" ? work.license.trim() : "";
  if (/(^|[^a-z])nc([^a-z]|$)|non-?commercial/i.test(licence)) return false;
  if (work.source === "open_license") return licence.length > 0;
  return true;
}

/** Why a licensed work can't be sold, or null when it can. */
export function licensedPricingProblem(work: LicensedFields): string | null {
  if (licenceAllowsSale(work)) return null;
  return typeof work.license === "string" && work.license.trim()
    ? `This work's licence (${work.license.trim()}) doesn't allow selling it.`
    : "This work has no stated licence, so it can't be sold.";
}

/** What one chapter of a work costs, under the work's pricing mode. 0 = free. */
export function chapterPrice(
  work: LicensedFields & { pricingMode?: unknown; fixedChapterPrice?: unknown },
  chapter: { chapterNumber?: unknown; coinPrice?: unknown },
  author: PricingUser | null | undefined,
): number {
  if (work.pricingMode === "free") return 0;
  if (isLicensedWork(work)) {
    // Only an admin-set fixed price counts; imported per-chapter prices never do. Fails free.
    if (work.pricingMode !== "fixed" || !licenceAllowsSale(work)) return 0;
    const n = chapter.chapterNumber as number, price = work.fixedChapterPrice as number;
    if (!Number.isInteger(n) || n <= FREE_CREATOR_CHAPTERS) return 0;
    if (!Number.isInteger(price) || price < MIN_PAID_CHAPTER_PRICE || price > MAX_CREATOR_CHAPTER_PRICE) return 0;
    return price;
  }
  const stored = work.pricingMode === "fixed" ? work.fixedChapterPrice : chapter.coinPrice;
  return effectiveCreatorChapterPrice(chapter.chapterNumber as number, stored as number, author);
}

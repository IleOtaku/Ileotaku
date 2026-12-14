/**
 * Age protection, shared by the browser and the server.
 *
 * - Everyone gives a full date of birth once (at signup, or in a one-time prompt for accounts made
 *   before this existed). Only the server records it, in `ageRecords/{uid}`, which no browser can
 *   read or write. After that it is locked: only an admin can correct it, and every correction is
 *   audited.
 * - The profile carries only what the rest of the app needs, all written by the server alone:
 *   `ageConfirmedAt`, `adultFrom` (the day the person turns 18), `ageBlocked` (under 13).
 * - Explicit (R) content needs more than a birthday anyone could type: an admin checks an ID
 *   photo (`adultVerifiedAt`), and the person must also switch `showExplicit` on themselves.
 *   The ID photo is stored privately and deleted as soon as an admin decides.
 */

export const MIN_AGE = 13;
export const ADULT_AGE = 18;
export const MAX_AGE = 120;

export interface AgeFields {
  ageConfirmedAt?: string | null;
  adultFrom?: string | null;
  ageBlocked?: boolean | null;
  adultVerifiedAt?: string | null;
  showExplicit?: boolean | null;
  adultVerification?: { status?: string | null; submittedAt?: string | null; reason?: string | null } | null;
}

export interface BirthDate {
  year: number;
  month: number; // 1-12
  day: number;
}

/** Parses "YYYY-MM-DD" into a real calendar date, or null (31 February, junk, wrong shape). */
export function parseBirthDate(value: unknown): BirthDate | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { year, month, day };
}

export function formatBirthDate(b: BirthDate): string {
  return `${b.year}-${String(b.month).padStart(2, "0")}-${String(b.day).padStart(2, "0")}`;
}

/** Whole years old on `now` (UTC calendar day). */
export function ageOn(b: BirthDate, now: Date = new Date()): number {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  const d = now.getUTCDate();
  let age = y - b.year;
  if (m < b.month || (m === b.month && d < b.day)) age -= 1;
  return age;
}

/** Midnight UTC on the 18th birthday. Someone born on 29 February turns 18 on 1 March. */
export function adultFromDate(b: BirthDate): string {
  // Only 29 February can be missing in the target year; Date.UTC rolls that over to 1 March.
  return new Date(Date.UTC(b.year + ADULT_AGE, b.month - 1, b.day)).toISOString();
}

export type BirthDateProblem = "invalid" | "future" | "too_old" | null;

/** Checks a typed date of birth. Being under 13 is NOT a problem here (the caller decides). */
export function birthDateProblem(b: BirthDate | null, now: Date = new Date()): BirthDateProblem {
  if (!b) return "invalid";
  if (Date.UTC(b.year, b.month - 1, b.day) > now.getTime()) return "future";
  if (ageOn(b, now) > MAX_AGE) return "too_old";
  return null;
}

export function ageConfirmed(p: AgeFields | null | undefined): boolean {
  return typeof p?.ageConfirmedAt === "string" && p.ageConfirmedAt.length > 0;
}

/** 18 or over by their recorded date of birth (not yet ID-checked). */
export function isAdultByAge(p: AgeFields | null | undefined, now: number = Date.now()): boolean {
  const from = typeof p?.adultFrom === "string" ? Date.parse(p.adultFrom) : NaN;
  return Number.isFinite(from) && from <= now;
}

export function adultVerified(p: AgeFields | null | undefined): boolean {
  return typeof p?.adultVerifiedAt === "string" && p.adultVerifiedAt.length > 0;
}

/** May see explicit (R) works: ID-checked by an admin AND opted in. Same test as the rules and
 * the chapter API, so the browser never shows what the server would refuse. */
export function canSeeExplicit(p: AgeFields | null | undefined): boolean {
  return adultVerified(p) && p?.showExplicit === true;
}

export type AdultCheckState = "not_confirmed" | "too_young" | "can_apply" | "pending" | "rejected" | "verified";

export function adultCheckState(p: AgeFields | null | undefined, now: number = Date.now()): AdultCheckState {
  if (!ageConfirmed(p)) return "not_confirmed";
  if (adultVerified(p)) return "verified";
  if (!isAdultByAge(p, now)) return "too_young";
  if (p?.adultVerification?.status === "pending") return "pending";
  if (p?.adultVerification?.status === "rejected") return "rejected";
  return "can_apply";
}

/** Profile fields only the server may write (also locked in firestore.rules). */
export const SERVER_AGE_FIELDS = ["ageConfirmedAt", "adultFrom", "ageBlocked", "adultVerifiedAt", "adultVerification"] as const;

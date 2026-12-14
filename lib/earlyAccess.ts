import { withObaPlatinum } from "./oba";
import { platinumPassActive } from "./referralRoulette";
/**
 * Platinum early access: a creator can release a chapter (or episode) to Platinum members first.
 * Members read it the moment it's published; everyone else EARLY_ACCESS_DAYS later.
 *
 * The chapter doc carries `earlyAccessUntil` (a Firestore Timestamp, so security rules can compare
 * it with request.time and refuse direct reads). /api/chapters/content enforces it for the app.
 */
export const EARLY_ACCESS_DAYS = 3;
export const EARLY_ACCESS_MS = EARLY_ACCESS_DAYS * 86_400_000;

/** Accepts a Firestore Timestamp (client or admin), a {seconds} object, an ISO string or millis. */
export function earlyAccessUntilMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value === "string") return Date.parse(value) || 0;
  const v = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
  if (typeof v.toMillis === "function") return v.toMillis();
  const seconds = v.seconds ?? v._seconds;
  return typeof seconds === "number" ? seconds * 1000 : 0;
}

export function inEarlyAccess(chapter: { earlyAccessUntil?: unknown } | null | undefined, now = Date.now()): boolean {
  return earlyAccessUntilMs(chapter?.earlyAccessUntil) > now;
}

/** Platinum features right now: paying (platinumUntil in the future), complimentary staff, or a
 * referral-roulette pass (features only; credits check hasPaidPlatinumNow, which ignores passes). */
export function platinumActiveNow(
  profile: { isPlatinum?: unknown; platinumUntil?: unknown; isFounder?: unknown; isAdmin?: unknown; obaUntil?: unknown; platinumPassUntil?: unknown } | null | undefined,
  now = Date.now(),
): boolean {
  if (!profile) return false;
  if (profile.isFounder === true || profile.isAdmin === true) return true;
  if (platinumPassActive(profile, now)) return true;
  // Oba includes Platinum.
  profile = withObaPlatinum(profile, now);
  if (profile.isPlatinum !== true) return false;
  const until = typeof profile.platinumUntil === "string" ? Date.parse(profile.platinumUntil) : NaN;
  return Number.isFinite(until) && until > now;
}

export function earlyAccessLabel(untilMs: number): string {
  return new Date(untilMs).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

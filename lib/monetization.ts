/**
 * Creator monetisation: who may charge for chapters and earn money.
 *
 * Making an account a creator is free and instant, so it can't also be the key to the till: if it
 * were, every new account could put prices on its books and collect tips. Earning is a programme a
 * creator qualifies for, like YouTube's Partner Programme or TikTok's Creator Rewards:
 *
 *  - an approved creator or publisher badge (admin-reviewed, see lib/verificationPolicy.ts),
 *  - an account at least MONETIZATION_MIN_ACCOUNT_DAYS old,
 *  - MONETIZATION_MIN_FOLLOWERS followers,
 *  - MONETIZATION_MIN_AUDIENCE different people who have read one of their chapters, finished one
 *    of their episodes or finished one of their videos (counted by the server, never the author),
 *  - good standing.
 *
 * Once a creator qualifies they turn it on themselves (and accept the Creator Agreement); a super
 * admin can also grant it (founding creators, publishers) or take it away. The server's record of
 * that lives in `creatorMonetization/{uid}`, which only the Admin SDK writes. `users/{uid}.monetized`
 * is a display copy the server keeps in step; server checks always replace it with the record.
 *
 * Until monetisation is on, everything a creator publishes is free to read, and they can't receive
 * tips or animation pay. Money already earned is never taken back.
 */

export const MONETIZATION_MIN_ACCOUNT_DAYS = 30;
export const MONETIZATION_MIN_FOLLOWERS = 100;
export const MONETIZATION_MIN_AUDIENCE = 100;
export const MONETIZATION_COLLECTION = "creatorMonetization";
/** `creatorAudience/{creatorUid}` holds `{ count }`; `.../people/{viewerUid}` marks who counted. */
export const CREATOR_AUDIENCE_COLLECTION = "creatorAudience";

export interface MonetizationSubject {
  isFounder?: boolean;
  isAdmin?: boolean;
  isCreator?: boolean;
  isPublisher?: boolean;
  isVerified?: boolean;
  verifiedType?: string | null;
  isBanned?: boolean;
  creatorAccessRevoked?: boolean;
  suspendedUntil?: string | null;
  monetized?: boolean;
}

export interface MonetizationRecord {
  status?: "active" | "revoked";
  since?: string;
  grantedBy?: string;
  reason?: string;
}

/** Founders and admins publish for the platform and are never gated. */
export function isStaffCreator(u: MonetizationSubject | null | undefined): boolean {
  return !!u && (u.isFounder === true || u.isAdmin === true);
}

export function hasCreatorBadge(u: MonetizationSubject | null | undefined): boolean {
  return !!u && u.isVerified === true && (u.verifiedType === "creator" || u.verifiedType === "publisher");
}

/** May this account earn money right now? */
export function monetizationActive(u: MonetizationSubject | null | undefined): boolean {
  if (!u) return false;
  if (isStaffCreator(u)) return true;
  if (u.isBanned === true || u.creatorAccessRevoked === true) return false;
  if (u.isCreator !== true && u.isPublisher !== true) return false;
  return u.monetized === true;
}

/** The profile with `monetized` taken from the server's record, never from the profile itself. */
export function withMonetizationRecord<T extends object>(profile: T | null | undefined, record: MonetizationRecord | null | undefined): (T & { monetized: boolean }) | null {
  if (!profile) return null;
  return { ...profile, monetized: record?.status === "active" };
}

export interface MonetizationEvidence {
  createdAt: string;
  followers: number;
  audience: number;
}

export interface MonetizationCheck {
  id: "creator" | "badge" | "age" | "followers" | "audience" | "standing";
  label: string;
  met: boolean;
  progress?: { have: number; need: number };
}

export function evaluateMonetization(
  profile: MonetizationSubject & Record<string, unknown>,
  evidence: MonetizationEvidence,
  record: MonetizationRecord | null | undefined,
  now = Date.now(),
): { eligible: boolean; active: boolean; revoked: boolean; checks: MonetizationCheck[] } {
  const ageDays = Math.floor((now - Date.parse(evidence.createdAt)) / 86_400_000);
  const suspendedUntil = Date.parse(String(profile.suspendedUntil ?? ""));
  const checks: MonetizationCheck[] = [
    { id: "creator", label: "Creator or publisher account", met: (profile.isCreator === true || profile.isPublisher === true) && profile.creatorAccessRevoked !== true },
    { id: "badge", label: "Approved creator badge (free — apply in Settings)", met: hasCreatorBadge(profile) },
    { id: "age", label: `Account at least ${MONETIZATION_MIN_ACCOUNT_DAYS} days old`, met: Number.isFinite(ageDays) && ageDays >= MONETIZATION_MIN_ACCOUNT_DAYS, progress: { have: Number.isFinite(ageDays) ? Math.max(0, ageDays) : 0, need: MONETIZATION_MIN_ACCOUNT_DAYS } },
    { id: "followers", label: `${MONETIZATION_MIN_FOLLOWERS} followers`, met: evidence.followers >= MONETIZATION_MIN_FOLLOWERS, progress: { have: evidence.followers, need: MONETIZATION_MIN_FOLLOWERS } },
    { id: "audience", label: `${MONETIZATION_MIN_AUDIENCE} people have read, watched or finished your work`, met: evidence.audience >= MONETIZATION_MIN_AUDIENCE, progress: { have: evidence.audience, need: MONETIZATION_MIN_AUDIENCE } },
    { id: "standing", label: "Account in good standing", met: profile.isBanned !== true && profile.isSuspended !== true && !(suspendedUntil > now) },
  ];
  const revoked = record?.status === "revoked";
  return {
    eligible: !revoked && checks.every((c) => c.met),
    active: monetizationActive(withMonetizationRecord(profile, record)),
    revoked,
    checks,
  };
}

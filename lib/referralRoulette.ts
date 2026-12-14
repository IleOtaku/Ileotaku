/**
 * Referral roulette: a friend you invited buys Platinum or Oba, and once that payment has gone
 * REFERRAL_CLEARANCE_DAYS without a refund or chargeback you get one spin. Every prize is a
 * Platinum-features pass: ad-free reading, early access, cover styles, packs and the rest of the
 * Platinum perks for a while. A pass never carries Platinum credits and has no money behind it,
 * so it never funds creators and never shows up in the Platinum pool.
 *
 * Data (all server-written):
 *  - users/{uid}.platinumPassUntil (ISO): the pass end. Only /api/referrals/rewards writes it.
 *  - referralSpins/{refereeUid}: one spin per invited friend, ever. See lib/server/referralRoulette.ts.
 *
 * Pure and client-safe.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The friend must buy within this many days of signing up for the spin to count. */
export const REFERRAL_PURCHASE_WINDOW_DAYS = 30;
/** The friend's payment must go this long without a refund or chargeback first. */
export const REFERRAL_CLEARANCE_DAYS = 7;

export interface RoulettePrize {
  id: string;
  label: string;
  durationMs: number;
  /** Chance out of 100. The odds are published in the app and on the help page. */
  weight: number;
}

export const ROULETTE_PRIZES: readonly RoulettePrize[] = [
  { id: "30m", label: "30 minutes", durationMs: 30 * MINUTE, weight: 25 },
  { id: "2h", label: "2 hours", durationMs: 2 * HOUR, weight: 20 },
  { id: "6h", label: "6 hours", durationMs: 6 * HOUR, weight: 15 },
  { id: "1d", label: "1 day", durationMs: DAY, weight: 15 },
  { id: "2d", label: "2 days", durationMs: 2 * DAY, weight: 10 },
  { id: "5d", label: "5 days", durationMs: 5 * DAY, weight: 9 },
  { id: "7d", label: "7 days", durationMs: 7 * DAY, weight: 4 },
  { id: "14d", label: "14 days", durationMs: 14 * DAY, weight: 2 },
];

export const ROULETTE_TOTAL_WEIGHT = ROULETTE_PRIZES.reduce((sum, p) => sum + p.weight, 0);

export function prizeById(id: unknown): RoulettePrize | null {
  return ROULETTE_PRIZES.find((p) => p.id === id) ?? null;
}

/** `roll` is a whole number in [0, ROULETTE_TOTAL_WEIGHT), drawn on the server. */
export function prizeForRoll(roll: number): RoulettePrize {
  if (!Number.isInteger(roll) || roll < 0 || roll >= ROULETTE_TOTAL_WEIGHT) throw new RangeError("Roll out of range.");
  let edge = 0;
  for (const prize of ROULETTE_PRIZES) {
    edge += prize.weight;
    if (roll < edge) return prize;
  }
  return ROULETTE_PRIZES[ROULETTE_PRIZES.length - 1];
}

const ms = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : NaN);

type PassProfile = { platinumPassUntil?: unknown };
type MemberProfile = PassProfile & { isPlatinum?: unknown; platinumUntil?: unknown; obaUntil?: unknown };

export function platinumPassActive(profile: PassProfile | null | undefined, now = Date.now()): boolean {
  const until = ms(profile?.platinumPassUntil);
  return Number.isFinite(until) && until > now;
}

/** Paid Platinum (or Oba) running right now, ignoring any pass. */
function paidThrough(profile: MemberProfile, now: number): number {
  const plat = profile.isPlatinum === true ? ms(profile.platinumUntil) : NaN;
  const oba = ms(profile.obaUntil);
  return Math.max(now, Number.isFinite(plat) ? plat : 0, Number.isFinite(oba) ? oba : 0);
}

/**
 * Where a newly won pass runs: it starts once whatever the member already has runs out (paid
 * Platinum, Oba, or an earlier pass), so a prize is never swallowed by time they already have.
 */
export function passWindowFor(profile: MemberProfile, durationMs: number, now = Date.now()): { from: string; until: string } {
  const pass = ms(profile.platinumPassUntil);
  const start = Math.max(paidThrough(profile, now), Number.isFinite(pass) ? pass : 0);
  return { from: new Date(start).toISOString(), until: new Date(start + durationMs).toISOString() };
}

/**
 * The signed-in profile as the app should see it while a pass runs: Platinum features on
 * (isPlatinum, platinumUntil = pass end), marked `platinumViaPass` so anything about money
 * (credits, the "already subscribed" state on the pricing page) can tell it isn't paid.
 * Only used for the in-memory copy, never written back.
 */
export function withPlatinumPass<T extends MemberProfile>(profile: T, now = Date.now()): T & { platinumViaPass?: boolean } {
  if (!platinumPassActive(profile, now)) return profile;
  const paid = profile.isPlatinum === true && ms(profile.platinumUntil) > now;
  if (paid) return profile;
  return { ...profile, isPlatinum: true, platinumUntil: profile.platinumPassUntil as string, platinumViaPass: true };
}

export function formatPassDuration(durationMs: number): string {
  return ROULETTE_PRIZES.find((p) => p.durationMs === durationMs)?.label ?? `${Math.round(durationMs / HOUR)} hours`;
}

/**
 * Pure, dependency-free money maths for the creator ledger. Everything is integer kobo; every
 * split rounds DOWN for the creator-facing side only where a remainder must go somewhere, and
 * allocations always sum back to exactly their input (largest-remainder method), so no kobo is
 * created or lost.
 */

export type LedgerEntryType =
  /** + creator share of a reader's Purchased-Coin chapter unlock. */
  | "chapter_unlock"
  /** + creator share of a Purchased-Coin unlock of a paid animation episode or AI Shorts part. */
  | "episode_unlock"
  /** + creator share of a Purchased-Coin tip. */
  | "tip"
  /** + creator share of a Purchased-Coin gift (lib/gifts.ts). */
  | "gift"
  /** + creator share of a Purchased-Coin sticker-pack sale. */
  | "sticker_sale"
  /** + creator share of a Purchased-Coin flair-pack sale (lib/packs.ts). */
  | "flair_pack_sale"
  /** + creator share of the closed monthly user-centric Platinum pool (before Platinum credits). */
  | "platinum_pool"
  /** + creator pay for Platinum credits a member spent on one of their chapters. */
  | "platinum_credit"
  /** ± two-person-approved manual correction. */
  | "adjustment"
  /** − money removed from earnings (e.g. confirmed fraud/refund), never below zero by itself. */
  | "clawback"
  /** − reserved money handed to Paystack as a transfer. */
  | "payout"
  /** + a payout transfer that failed or was reversed; money is owed again. */
  | "payout_returned"
  /** − money paid out directly from available balance: a payout made by the pre-ledger system
   * (migration script), or a transfer Paystack confirmed AFTER it had been returned to balance. */
  | "payout_direct";

export const EARNING_TYPES: readonly LedgerEntryType[] = ["chapter_unlock", "episode_unlock", "tip", "gift", "sticker_sale", "flair_pack_sale", "platinum_pool", "platinum_credit"];

export interface BalanceDeltas {
  availableKobo: number;
  reservedKobo: number;
  /** Earnings still inside the hold period (EARNINGS_HOLD_DAYS); not payable yet. */
  pendingKobo: number;
  lifetimeEarnedKobo: number;
  lifetimePaidOutKobo: number;
}

export function assertKobo(value: number, label = "amount"): number {
  if (!Number.isSafeInteger(value)) throw new Error(`INVALID_KOBO:${label}`);
  return value;
}

/** NGN (possibly fractional, from cost-basis maths) to integer kobo. */
export function ngnToKobo(ngn: unknown): number {
  return typeof ngn === "number" && Number.isFinite(ngn) && ngn > 0 ? Math.round(ngn * 100) : 0;
}

/** Flat ledger-entry refs showing how a coin-funded earning was worked out, so the creator's
 * Payout tab can break it down (lib/earningsBreakdown.ts): what the buyer paid for those coins,
 * what was left after VAT and the card fee, and the share. Never identifies the buyer. */
export function coinBreakdownRefs(spend: { costBasisSpentNGN: number; netBasisSpentNGN: number }, shareBps: number) {
  return { paidKobo: ngnToKobo(spend.costBasisSpentNGN), netKobo: ngnToKobo(spend.netBasisSpentNGN), shareBps };
}

/** Creator share of a base amount: floor(base × bps / 10000). The sub-kobo remainder stays with
 * the platform, so the platform can never owe more than it received. */
export function shareOfKobo(baseKobo: number, bps: number): number {
  assertKobo(baseKobo, "base");
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) throw new Error("INVALID_BPS");
  if (baseKobo <= 0) return 0;
  return Math.floor((baseKobo * bps) / 10000);
}

/**
 * How one ledger entry moves the balance document. Invariant (tested):
 *   Σ entry.amountKobo  ==  availableKobo + reservedKobo + pendingKobo
 * Earnings posted with `held` land in pendingKobo and move to availableKobo when they mature
 * (maturityDeltas); reservations move money between available and reserved without an entry; a
 * `payout` entry is written when reserved money is actually handed to Paystack.
 */
export function balanceDeltas(type: LedgerEntryType, amountKobo: number, held = false): BalanceDeltas {
  assertKobo(amountKobo);
  const zero: BalanceDeltas = { availableKobo: 0, reservedKobo: 0, pendingKobo: 0, lifetimeEarnedKobo: 0, lifetimePaidOutKobo: 0 };
  switch (type) {
    case "chapter_unlock":
    case "episode_unlock":
    case "tip":
    case "gift":
    case "sticker_sale":
    case "flair_pack_sale":
    case "platinum_pool":
    case "platinum_credit":
      if (amountKobo <= 0) throw new Error("EARNING_MUST_BE_POSITIVE");
      return held
        ? { ...zero, pendingKobo: amountKobo, lifetimeEarnedKobo: amountKobo }
        : { ...zero, availableKobo: amountKobo, lifetimeEarnedKobo: amountKobo };
    case "adjustment":
      if (amountKobo === 0) throw new Error("ADJUSTMENT_MUST_BE_NONZERO");
      return { ...zero, availableKobo: amountKobo, lifetimeEarnedKobo: amountKobo };
    case "clawback":
      if (amountKobo >= 0) throw new Error("CLAWBACK_MUST_BE_NEGATIVE");
      return { ...zero, availableKobo: amountKobo, lifetimeEarnedKobo: amountKobo };
    case "payout":
      if (amountKobo >= 0) throw new Error("PAYOUT_MUST_BE_NEGATIVE");
      return { ...zero, reservedKobo: amountKobo, lifetimePaidOutKobo: -amountKobo };
    case "payout_returned":
      if (amountKobo <= 0) throw new Error("RETURN_MUST_BE_POSITIVE");
      return { ...zero, availableKobo: amountKobo, lifetimePaidOutKobo: -amountKobo };
    case "payout_direct":
      if (amountKobo >= 0) throw new Error("DIRECT_PAYOUT_MUST_BE_NEGATIVE");
      return { ...zero, availableKobo: amountKobo, lifetimePaidOutKobo: -amountKobo };
    default:
      throw new Error("UNKNOWN_LEDGER_TYPE");
  }
}

/** Matured earnings move from pending to available; the ledger total is unchanged. */
export function maturityDeltas(amountKobo: number): Pick<BalanceDeltas, "availableKobo" | "pendingKobo"> {
  assertKobo(amountKobo);
  if (amountKobo <= 0) throw new Error("MATURITY_MUST_BE_POSITIVE");
  return { availableKobo: amountKobo, pendingKobo: -amountKobo };
}

/** Creator pay per Platinum credit: the member's creator pool for the month divided evenly across
 * their monthly credits, rounded down, so all of them together can never exceed the pool. */
export function perCreditKobo(memberNetKobo: number, shareBps: number, monthlyCredits: number): number {
  assertKobo(memberNetKobo, "net");
  if (!Number.isInteger(monthlyCredits) || monthlyCredits <= 0) throw new Error("INVALID_CREDITS");
  return Math.floor(shareOfKobo(Math.max(0, memberNetKobo), shareBps) / monthlyCredits);
}

/**
 * Split `totalKobo` across keys in proportion to non-negative weights using the largest-remainder
 * method. Ties break by key so the result is deterministic. Returns only keys with a share > 0.
 */
export function allocateByWeights(totalKobo: number, weights: Map<string, number>): Map<string, number> {
  assertKobo(totalKobo, "total");
  const entries = Array.from(weights.entries()).filter(([, w]) => Number.isFinite(w) && w > 0);
  const out = new Map<string, number>();
  if (totalKobo <= 0 || entries.length === 0) return out;
  const weightSum = entries.reduce((s, [, w]) => s + w, 0);
  let assigned = 0;
  const remainders: { key: string; rem: number }[] = [];
  for (const [key, w] of entries) {
    const exact = (totalKobo * w) / weightSum;
    const base = Math.floor(exact);
    assigned += base;
    out.set(key, base);
    remainders.push({ key, rem: exact - base });
  }
  remainders.sort((a, b) => b.rem - a.rem || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (let i = 0; i < totalKobo - assigned; i++) {
    const { key } = remainders[i % remainders.length];
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  for (const [key, v] of out) if (v <= 0) out.delete(key);
  return out;
}

/** Calendar-month addition that clamps to the target month's last day (Jan 31 + 1 → Feb 28/29),
 * instead of JavaScript's setMonth overflow (Jan 31 + 1 → Mar 3). UTC throughout. */
export function addMonthsClamped(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const targetYear = y + Math.floor(m / 12);
  const targetMonth = ((m % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(
    targetYear, targetMonth, Math.min(date.getUTCDate(), lastDay),
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds(),
  ));
}

/**
 * Revenue recognition for a prepaid membership covering [startMs, endMs): spread `totalKobo`
 * across the UTC calendar months it overlaps, in proportion to time covered. A ₦20,000 annual
 * plan therefore funds twelve months of creator payouts rather than one month's windfall.
 */
export function allocateAcrossMonths(startMs: number, endMs: number, totalKobo: number): { period: string; amountKobo: number }[] {
  assertKobo(totalKobo, "total");
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || totalKobo <= 0) return [];
  const weights = new Map<string, number>();
  let cursor = startMs;
  while (cursor < endMs) {
    const d = new Date(cursor);
    const nextMonth = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const sliceEnd = Math.min(nextMonth, endMs);
    weights.set(d.toISOString().slice(0, 7), sliceEnd - cursor);
    cursor = sliceEnd;
  }
  const shares = allocateByWeights(totalKobo, weights);
  return Array.from(weights.keys())
    .filter((period) => (shares.get(period) ?? 0) > 0)
    .map((period) => ({ period, amountKobo: shares.get(period)! }));
}

export interface UserCentricResult {
  /** creator uid → kobo owed for the period. */
  creatorTotals: Map<string, number>;
  /** Σ recognised subscriber revenue considered. */
  recognisedKobo: number;
  /** Σ creator share across subscribers who read at least one eligible creator chapter. */
  allocatedKobo: number;
  /** Creator share of subscribers who read nothing eligible (retained by the platform). */
  unallocatedKobo: number;
  subscribersWithReads: number;
}

/**
 * User-centric Platinum distribution: each subscriber's creator share (bps of THEIR recognised
 * fee for the month) is split only across the creators that subscriber read, by read count.
 * One account reading a work a thousand times can only ever move its own subscription money.
 */
export function distributeUserCentric(
  recognisedBySubscriber: Map<string, number>,
  readsBySubscriber: Map<string, Map<string, number>>,
  bps: number,
): UserCentricResult {
  const creatorTotals = new Map<string, number>();
  let recognisedKobo = 0, allocatedKobo = 0, unallocatedKobo = 0, subscribersWithReads = 0;
  for (const [subscriber, revenue] of Array.from(recognisedBySubscriber.entries()).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!Number.isSafeInteger(revenue) || revenue <= 0) continue;
    recognisedKobo += revenue;
    const pool = shareOfKobo(revenue, bps);
    const reads = readsBySubscriber.get(subscriber);
    const split = reads ? allocateByWeights(pool, reads) : new Map<string, number>();
    if (split.size === 0) {
      unallocatedKobo += pool;
      continue;
    }
    subscribersWithReads++;
    for (const [creator, kobo] of split) {
      creatorTotals.set(creator, (creatorTotals.get(creator) ?? 0) + kobo);
      allocatedKobo += kobo;
    }
  }
  return { creatorTotals, recognisedKobo, allocatedKobo, unallocatedKobo, subscribersWithReads };
}

/**
 * Platinum revenue — recognised month by month, and the monthly accounting close.
 *
 *   platinumRevenue/{sourceKey}_{period}   recognised slice of one Platinum purchase for one month,
 *                                          gross (amountKobo) and after VAT and fees (netKobo)
 *   platinumPoolCloses/{period}            the month's close record (idempotent)
 *
 * How a subscriber's money reaches creators:
 *  1. A Platinum purchase (cash, or Purchased Coins at their verified value) is spread across the
 *     calendar months its membership window covers (allocateAcrossMonths), so an annual plan funds
 *     twelve months rather than one.
 *  2. Each month the member gets PLATINUM_MONTHLY_CREDITS to unlock chapters. Every credit spent
 *     pays the chapter's creator a fixed rate from that member's own net revenue for the month
 *     (lib/server/platinumCredits.ts), posted at unlock time like a coin unlock.
 *  3. After month-end + PLATINUM_CLOSE_GRACE_MS the month is closed: a record of revenue, net,
 *     credit payments and what the platform kept (including unused credits).
 */
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { PLATINUM_CLOSE_GRACE_MS, isValidPeriod, netRevenueKobo, periodBounds, periodLabel } from "@/lib/earningsConfig";
import { HttpError } from "./firebaseAdmin";
import { addMonthsClamped, allocateAcrossMonths } from "./ledgerMath";

export const PLATINUM_REVENUE = "platinumRevenue";
/** Retired: read receipts fed the pre-credits pool. Kept so old records stay readable. */
export const PLATINUM_READ_RECEIPTS = "platinumReadReceipts";
/** Same string as lib/server/platinumCredits.ts (kept local to avoid an import cycle). */
const PLATINUM_CREDITS = "platinumCredits";
export const PLATINUM_POOL_CLOSES = "platinumPoolCloses";

/** A profile's paid Platinum is active right now. Founder/admin complimentary Platinum carries no
 * revenue, so it never needs a receipt. */
export function hasPaidPlatinum(profile: Record<string, unknown>, nowMs = Date.now()): boolean {
  if (profile.isPlatinum !== true) return false;
  const until = typeof profile.platinumUntil === "string" ? Date.parse(profile.platinumUntil) : NaN;
  return Number.isFinite(until) && until > nowMs;
}

/** New membership window: starts now, or where the current paid window ends (extension). */
export function platinumWindow(profile: Record<string, unknown>, months: number, now = new Date()): { start: Date; end: Date } {
  const current = typeof profile.platinumUntil === "string" ? Date.parse(profile.platinumUntil) : NaN;
  const start = Number.isFinite(current) && current > now.getTime() ? new Date(current) : now;
  return { start, end: addMonthsClamped(start, months) };
}

/** Write the per-month recognition slices for one Platinum purchase inside its settlement
 * transaction. Deterministic ids make a retried settlement a no-op overwrite. */
export function recordPlatinumRevenueInTx(
  tx: Transaction,
  db: Firestore,
  input: { uid: string; source: "paystack" | "coins"; sourceRef: string; window: { start: Date; end: Date }; amountKobo: number; netKobo: number; tier: string },
): number {
  const slices = allocateAcrossMonths(input.window.start.getTime(), input.window.end.getTime(), input.amountKobo);
  // The net (after VAT and fees) is spread across the same months; it's what funds creators.
  const netSlices = allocateAcrossMonths(input.window.start.getTime(), input.window.end.getTime(), Math.max(0, Math.min(input.netKobo, input.amountKobo)));
  const netByPeriod = new Map(netSlices.map((s) => [s.period, s.amountKobo]));
  const key = `${input.source === "paystack" ? "ps" : "coin"}_${input.sourceRef}`.replace(/[^A-Za-z0-9_.-]/g, "_");
  const createdAt = new Date().toISOString();
  for (const slice of slices) {
    tx.set(db.collection(PLATINUM_REVENUE).doc(`${key}_${slice.period}`), {
      uid: input.uid,
      source: input.source,
      sourceRef: input.sourceRef,
      tier: input.tier,
      period: slice.period,
      amountKobo: slice.amountKobo,
      netKobo: netByPeriod.get(slice.period) ?? 0,
      totalKobo: input.amountKobo,
      windowStart: input.window.start.toISOString(),
      windowEnd: input.window.end.toISOString(),
      createdAt,
    });
  }
  return slices.length;
}

export function readReceiptId(period: string, readerUid: string, workId: string, chapterId: string): string {
  return `${period}_${readerUid}_${workId}_${chapterId}`;
}

export function closableAt(period: string): number {
  return periodBounds(period).end.getTime() + PLATINUM_CLOSE_GRACE_MS;
}

export interface PlatinumCloseSummary {
  period: string;
  status: "closed";
  /** Platinum revenue recognised for the month, before VAT and fees. */
  recognisedKobo: number;
  /** The same, after VAT and Paystack fees (excluding refunded purchases). */
  netKobo: number;
  excludedRefundKobo: number;
  /** Paid to creators for Platinum credits spent this month (posted as each unlock happened). */
  creditsPaidKobo: number;
  creditsUsed: number;
  /** What the platform kept: net revenue minus credit payments (includes unused credits). */
  platformKeptKobo: number;
  subscriberCount: number;
  creatorCount: number;
  closedAt: string;
  closedBy: string;
  /** Kept for the accountant screen's older fields. */
  allocatedKobo: number;
  unallocatedKobo: number;
}

const ACTIVE_OR_DONE_REFUND = new Set(["pending", "processing", "needs-attention", "processed"]);
const STALE_CLOSING_MS = 10 * 60 * 1000;

/**
 * Closes a finished month: records how its Platinum money was split. Creators were already paid
 * per credit at unlock time (lib/server/platinumCredits.ts), so nothing is posted here; this is the
 * accounting record (revenue, net, credit payments, platform share). Idempotent.
 */
export async function closePlatinumPeriod(db: Firestore, period: string, actorUid: string, nowMs = Date.now()): Promise<PlatinumCloseSummary> {
  if (!isValidPeriod(period)) throw new HttpError(400, "Choose a valid month.");
  if (nowMs < closableAt(period)) {
    throw new HttpError(409, `${periodLabel(period)} can be closed from ${new Date(closableAt(period)).toUTCString()} (two days after month-end, so late refunds land first).`);
  }
  const closeRef = db.collection(PLATINUM_POOL_CLOSES).doc(period);
  const existing = await db.runTransaction(async (tx) => {
    const snap = await tx.get(closeRef);
    const data = snap.exists ? snap.data() ?? {} : null;
    if (data?.status === "closed") return data as PlatinumCloseSummary;
    if (data?.status === "closing" && nowMs - Date.parse(String(data.startedAt)) < STALE_CLOSING_MS) {
      throw new HttpError(409, `${periodLabel(period)} is already being closed. Try again in a few minutes.`);
    }
    tx.set(closeRef, { period, status: "closing", startedAt: new Date(nowMs).toISOString(), startedBy: actorUid }, { merge: true });
    return null;
  });
  if (existing) return existing;

  try {
    const [revenueSnap, creditsSnap] = await Promise.all([
      db.collection(PLATINUM_REVENUE).where("period", "==", period).get(),
      db.collection(PLATINUM_CREDITS).where("period", "==", period).get(),
    ]);

    const paystackRefs = Array.from(new Set(revenueSnap.docs
      .map((d) => d.data())
      .filter((r) => r.source === "paystack" && typeof r.sourceRef === "string")
      .map((r) => r.sourceRef as string)));
    const refunded = new Set<string>();
    for (let i = 0; i < paystackRefs.length; i += 100) {
      const refs = paystackRefs.slice(i, i + 100).map((ref) => db.collection("paystackCharges").doc(ref));
      if (refs.length === 0) continue;
      const snaps = await db.getAll(...refs);
      snaps.forEach((s) => {
        const status = s.data()?.refundStatus;
        if (typeof status === "string" && ACTIVE_OR_DONE_REFUND.has(status)) refunded.add(s.id);
      });
    }

    let recognisedKobo = 0;
    let netKobo = 0;
    let excludedRefundKobo = 0;
    const subscribers = new Set<string>();
    revenueSnap.forEach((doc) => {
      const r = doc.data();
      const gross = Number.isSafeInteger(r.amountKobo) && r.amountKobo > 0 ? (r.amountKobo as number) : 0;
      if (typeof r.uid !== "string" || gross === 0) return;
      recognisedKobo += gross;
      if (r.source === "paystack" && refunded.has(r.sourceRef)) {
        excludedRefundKobo += gross;
        return;
      }
      subscribers.add(r.uid);
      netKobo += Number.isSafeInteger(r.netKobo) && r.netKobo >= 0 ? Math.min(r.netKobo as number, gross) : netRevenueKobo(gross);
    });

    let creditsPaidKobo = 0;
    let creditsUsed = 0;
    creditsSnap.forEach((doc) => {
      const c = doc.data();
      creditsPaidKobo += Number.isSafeInteger(c.paidKobo) && c.paidKobo > 0 ? (c.paidKobo as number) : 0;
      creditsUsed += Number.isSafeInteger(c.used) && c.used > 0 ? (c.used as number) : 0;
    });
    // Informational only: never let a missing index stop the month from closing.
    const creatorCount = await db.collectionGroup("ledgerEntries").where("type", "==", "platinum_credit").where("period", "==", period).get()
      .then((creators) => new Set(creators.docs.map((d) => d.ref.parent.parent?.id).filter(Boolean)).size)
      .catch(() => 0);

    const summary: PlatinumCloseSummary = {
      period,
      status: "closed",
      recognisedKobo,
      netKobo,
      excludedRefundKobo,
      creditsPaidKobo,
      creditsUsed,
      platformKeptKobo: netKobo - creditsPaidKobo,
      subscriberCount: subscribers.size,
      creatorCount,
      closedAt: new Date().toISOString(),
      closedBy: actorUid,
      allocatedKobo: creditsPaidKobo,
      unallocatedKobo: Math.max(0, netKobo - creditsPaidKobo),
    };
    await closeRef.set(summary);
    return summary;
  } catch (error) {
    await closeRef.set({ lastError: error instanceof Error ? error.message : "Close failed" }, { merge: true }).catch(() => {});
    throw error;
  }
}

/**
 * Platinum creator pool — user-centric and revenue-recognised.
 *
 *   platinumRevenue/{sourceKey}_{period}   recognised slice of one Platinum purchase for one month
 *   platinumReadReceipts/{period}_{reader}_{work}_{chapter}   server-verified, one per chapter/month
 *   platinumPoolCloses/{period}            close record (status + totals); makes closing idempotent
 *
 * How a subscriber's money reaches creators:
 *  1. A Platinum purchase (cash, or Purchased Coins at their verified cost basis) is spread across
 *     the calendar months its membership window covers (allocateAcrossMonths), so an annual plan
 *     funds twelve months rather than one.
 *  2. While subscribed, each creator chapter they open records one server-side read receipt.
 *  3. After month-end + PLATINUM_CLOSE_GRACE_MS, the month is closed: for each subscriber,
 *     CREATOR_SHARE_BPS.platinum of THEIR recognised revenue is split across the creators THEY read.
 *     Purchases with any refund activity are excluded. Each creator gets one ledger entry
 *     `platinum_{period}`, posted exactly once.
 */
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { CREATOR_SHARE_BPS, PLATINUM_CLOSE_GRACE_MS, isValidPeriod, periodBounds, periodLabel } from "@/lib/earningsConfig";
import { postEntryOnce } from "./creatorLedger";
import { HttpError } from "./firebaseAdmin";
import { addMonthsClamped, allocateAcrossMonths, distributeUserCentric } from "./ledgerMath";

export const PLATINUM_REVENUE = "platinumRevenue";
export const PLATINUM_READ_RECEIPTS = "platinumReadReceipts";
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
  input: { uid: string; source: "paystack" | "coins"; sourceRef: string; window: { start: Date; end: Date }; amountKobo: number; tier: string },
): number {
  const slices = allocateAcrossMonths(input.window.start.getTime(), input.window.end.getTime(), input.amountKobo);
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
  recognisedKobo: number;
  excludedRefundKobo: number;
  allocatedKobo: number;
  unallocatedKobo: number;
  subscriberCount: number;
  subscribersWithReads: number;
  readCount: number;
  creatorCount: number;
  entriesPosted: number;
  closedAt: string;
  closedBy: string;
}

const ACTIVE_OR_DONE_REFUND = new Set(["pending", "processing", "needs-attention", "processed"]);
const STALE_CLOSING_MS = 10 * 60 * 1000;

export async function closePlatinumPeriod(db: Firestore, period: string, actorUid: string, nowMs = Date.now()): Promise<PlatinumCloseSummary> {
  if (!isValidPeriod(period)) throw new HttpError(400, "Choose a valid month.");
  if (nowMs < closableAt(period)) {
    throw new HttpError(409, `${periodLabel(period)} can be closed from ${new Date(closableAt(period)).toUTCString()} (two days after month-end, so late reads and refunds land first).`);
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
    const [revenueSnap, receiptSnap, animationSnap] = await Promise.all([
      db.collection(PLATINUM_REVENUE).where("period", "==", period).get(),
      db.collection(PLATINUM_READ_RECEIPTS).where("period", "==", period).get(),
      db.collection("animationWatchReceipts").where("period", "==", period).get(),
    ]);

    // Exclude any purchase with refund activity: creators are never paid from money that may
    // be going back to the buyer. (Coin-funded Platinum is covered by the coin refund hold.)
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

    const recognised = new Map<string, number>();
    let excludedRefundKobo = 0;
    revenueSnap.forEach((doc) => {
      const r = doc.data();
      const amount = Number.isSafeInteger(r.amountKobo) && r.amountKobo > 0 ? (r.amountKobo as number) : 0;
      if (typeof r.uid !== "string" || amount === 0) return;
      if (r.source === "paystack" && refunded.has(r.sourceRef)) {
        excludedRefundKobo += amount;
        return;
      }
      recognised.set(r.uid, (recognised.get(r.uid) ?? 0) + amount);
    });

    const reads = new Map<string, Map<string, number>>();
    const creatorReads = new Map<string, number>();
    let readCount = 0;
    const addRead = (reader: unknown, creator: unknown) => {
      if (typeof reader !== "string" || typeof creator !== "string" || !reader || !creator || reader === creator) return;
      const byCreator = reads.get(reader) ?? new Map<string, number>();
      byCreator.set(creator, (byCreator.get(creator) ?? 0) + 1);
      reads.set(reader, byCreator);
      creatorReads.set(creator, (creatorReads.get(creator) ?? 0) + 1);
      readCount++;
    };
    receiptSnap.forEach((doc) => {
      const r = doc.data();
      if (r.serverVerified === true) addRead(r.readerUid, r.creatorUid);
    });
    animationSnap.forEach((doc) => {
      const r = doc.data();
      if (r.serverVerified === true && r.isPlatinum === true) addRead(r.viewerUid, r.creatorUid);
    });

    const result = distributeUserCentric(recognised, reads, CREATOR_SHARE_BPS.platinum);
    let entriesPosted = 0;
    for (const [creatorUid, amountKobo] of Array.from(result.creatorTotals.entries()).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const posted = await postEntryOnce(db, {
        uid: creatorUid,
        entryId: `platinum_${period}`,
        type: "platinum_pool",
        amountKobo,
        period,
        description: `Platinum reads — ${periodLabel(period)}`,
        refs: { platinumReads: creatorReads.get(creatorUid) ?? 0 },
        actorUid,
      });
      if (posted) entriesPosted++;
    }

    const summary: PlatinumCloseSummary = {
      period,
      status: "closed",
      recognisedKobo: result.recognisedKobo,
      excludedRefundKobo,
      allocatedKobo: result.allocatedKobo,
      unallocatedKobo: result.unallocatedKobo,
      subscriberCount: recognised.size,
      subscribersWithReads: result.subscribersWithReads,
      readCount,
      creatorCount: result.creatorTotals.size,
      entriesPosted,
      closedAt: new Date().toISOString(),
      closedBy: actorUid,
    };
    await closeRef.set(summary);
    return summary;
  } catch (error) {
    // Leave the record "closing" with the error; entries already posted are idempotent, so a
    // retry after the stale window simply completes the rest.
    await closeRef.set({ lastError: error instanceof Error ? error.message : "Close failed" }, { merge: true }).catch(() => {});
    throw error;
  }
}

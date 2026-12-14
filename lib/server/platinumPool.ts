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
 *  3. Animation episodes are free to watch. After month-end + PLATINUM_CLOSE_GRACE_MS the month is
 *     closed: each paying member's finished episodes pay their animators ANIMATION_EPISODE_CREDITS
 *     credits' worth each, out of what that member's credits didn't use (never more), and the
 *     month's record is written: revenue, net, credit and animation payments, what the platform kept.
 */
import { withObaPlatinum } from "@/lib/oba";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { ANIMATION_EPISODE_CREDITS, CREATOR_SHARE_BPS, PLATINUM_CLOSE_GRACE_MS, PLATINUM_MONTHLY_CREDITS, isValidPeriod, netRevenueKobo, periodBounds, periodLabel } from "@/lib/earningsConfig";
import { earnsMoney, postEntryOnce } from "./creatorLedger";
import { profileWithMonetization } from "./monetization";
import { HttpError } from "./firebaseAdmin";
import { addMonthsClamped, allocateAcrossMonths, allocateByWeights, perCreditKobo, shareOfKobo } from "./ledgerMath";

export const PLATINUM_REVENUE = "platinumRevenue";
/** Retired: read receipts fed the pre-credits pool. Kept so old records stay readable. */
export const PLATINUM_READ_RECEIPTS = "platinumReadReceipts";
/** Same string as lib/server/platinumCredits.ts (kept local to avoid an import cycle). */
const PLATINUM_CREDITS = "platinumCredits";
export const PLATINUM_POOL_CLOSES = "platinumPoolCloses";

/** A profile's paid Platinum is active right now. Founder/admin complimentary Platinum carries no
 * revenue, so it never needs a receipt. */
export function hasPaidPlatinum(profile: Record<string, unknown>, nowMs = Date.now()): boolean {
  profile = withObaPlatinum(profile, nowMs); // Oba includes Platinum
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
  /** Paid to animators for episodes paying members watched (from their unused creator pool). */
  animationPaidKobo: number;
  episodeWatches: number;
  /** What the platform kept: net revenue minus credit and animation payments. */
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
    const [revenueSnap, creditsSnap, watchSnap] = await Promise.all([
      db.collection(PLATINUM_REVENUE).where("period", "==", period).get(),
      db.collection(PLATINUM_CREDITS).where("period", "==", period).get(),
      db.collection("animationWatchReceipts").where("period", "==", period).get(),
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
        // A disputed payment (open or lost) never funds creators either; a won dispute does.
        const dispute = s.data()?.disputeStatus;
        if (dispute === "open" || dispute === "lost") refunded.add(s.id);
      });
    }

    let recognisedKobo = 0;
    let netKobo = 0;
    let excludedRefundKobo = 0;
    const subscribers = new Set<string>();
    const netBySubscriber = new Map<string, number>();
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
      const sliceNet = Number.isSafeInteger(r.netKobo) && r.netKobo >= 0 ? Math.min(r.netKobo as number, gross) : netRevenueKobo(gross);
      netKobo += sliceNet;
      netBySubscriber.set(r.uid, (netBySubscriber.get(r.uid) ?? 0) + sliceNet);
    });

    let creditsPaidKobo = 0;
    let creditsUsed = 0;
    const creditsBySubscriber = new Map<string, { paidKobo: number; allowance: number }>();
    creditsSnap.forEach((doc) => {
      const c = doc.data();
      const paid = Number.isSafeInteger(c.paidKobo) && c.paidKobo > 0 ? (c.paidKobo as number) : 0;
      creditsPaidKobo += paid;
      creditsUsed += Number.isSafeInteger(c.used) && c.used > 0 ? (c.used as number) : 0;
      if (typeof c.uid === "string") {
        creditsBySubscriber.set(c.uid, {
          paidKobo: paid,
          allowance: Number.isSafeInteger(c.allowance) && c.allowance > 0 ? (c.allowance as number) : PLATINUM_MONTHLY_CREDITS,
        });
      }
    });

    // Animators: each paying member's finished episodes (one receipt per episode per month, written
    // by /api/animation/watch) earn their animators ANIMATION_EPISODE_CREDITS credits' worth at the
    // member's own rate, from what that member's credits left unspent, scaled down to fit it.
    const watchesBySubscriber = new Map<string, Map<string, number>>();
    let episodeWatches = 0;
    watchSnap.forEach((doc) => {
      const w = doc.data();
      if (w.serverVerified !== true || w.isPlatinum !== true || w.paidEpisode === true) return;
      if (typeof w.viewerUid !== "string" || typeof w.creatorUid !== "string" || w.viewerUid === w.creatorUid) return;
      if (!netBySubscriber.has(w.viewerUid)) return; // complimentary or refunded: no money behind it
      const byCreator = watchesBySubscriber.get(w.viewerUid) ?? new Map<string, number>();
      byCreator.set(w.creatorUid, (byCreator.get(w.creatorUid) ?? 0) + 1);
      watchesBySubscriber.set(w.viewerUid, byCreator);
      episodeWatches++;
    });
    // Only monetised animators are paid (lib/monetization.ts); the rest stays in the member's
    // unused pool, which is the platform's.
    const animatorIds = new Set<string>();
    watchesBySubscriber.forEach((byCreator) => byCreator.forEach((_, creator) => animatorIds.add(creator)));
    const paidAnimators = new Set<string>();
    for (const uid of Array.from(animatorIds)) {
      const snap = await db.collection("users").doc(uid).get();
      if (snap.exists && earnsMoney(await profileWithMonetization(db, uid, snap.data()))) paidAnimators.add(uid);
    }
    watchesBySubscriber.forEach((byCreator) => {
      for (const creator of Array.from(byCreator.keys())) if (!paidAnimators.has(creator)) byCreator.delete(creator);
    });
    const animatorTotals = new Map<string, number>();
    const animatorEpisodes = new Map<string, number>();
    for (const [viewer, byCreator] of Array.from(watchesBySubscriber.entries()).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const net = netBySubscriber.get(viewer) ?? 0;
      const credits = creditsBySubscriber.get(viewer) ?? { paidKobo: 0, allowance: PLATINUM_MONTHLY_CREDITS };
      const leftover = Math.max(0, shareOfKobo(net, CREATOR_SHARE_BPS.platinum) - credits.paidKobo);
      const episodeRate = perCreditKobo(net, CREATOR_SHARE_BPS.platinum, credits.allowance) * ANIMATION_EPISODE_CREDITS;
      const asked = new Map(Array.from(byCreator.entries()).map(([creator, episodes]) => [creator, episodes * episodeRate]));
      const askedTotal = Array.from(asked.values()).reduce((sum, v) => sum + v, 0);
      const paid = askedTotal <= leftover ? asked : allocateByWeights(leftover, asked);
      for (const [creator, kobo] of paid) {
        if (kobo <= 0) continue;
        animatorTotals.set(creator, (animatorTotals.get(creator) ?? 0) + kobo);
        animatorEpisodes.set(creator, (animatorEpisodes.get(creator) ?? 0) + (byCreator.get(creator) ?? 0));
      }
    }
    let animationPaidKobo = 0;
    for (const [creatorUid, amountKobo] of Array.from(animatorTotals.entries()).sort(([a], [b]) => (a < b ? -1 : 1))) {
      await postEntryOnce(db, {
        uid: creatorUid,
        entryId: `platinum_anim_${period}`,
        type: "platinum_pool",
        amountKobo,
        period,
        description: `Platinum episode watches — ${periodLabel(period)}`,
        refs: { episodeWatches: animatorEpisodes.get(creatorUid) ?? 0 },
        actorUid,
      });
      animationPaidKobo += amountKobo;
    }
    // Informational only: never let a missing index stop the month from closing.
    const creatorCount = await db.collectionGroup("ledgerEntries").where("type", "==", "platinum_credit").where("period", "==", period).get()
      .then((creators) => new Set([...creators.docs.map((d) => d.ref.parent.parent?.id).filter(Boolean), ...animatorTotals.keys()]).size)
      .catch(() => animatorTotals.size);

    const summary: PlatinumCloseSummary = {
      period,
      status: "closed",
      recognisedKobo,
      netKobo,
      excludedRefundKobo,
      creditsPaidKobo,
      creditsUsed,
      animationPaidKobo,
      episodeWatches,
      platformKeptKobo: netKobo - creditsPaidKobo - animationPaidKobo,
      subscriberCount: subscribers.size,
      creatorCount,
      closedAt: new Date().toISOString(),
      closedBy: actorUid,
      allocatedKobo: creditsPaidKobo + animationPaidKobo,
      unallocatedKobo: Math.max(0, netKobo - creditsPaidKobo - animationPaidKobo),
    };
    await closeRef.set(summary);
    return summary;
  } catch (error) {
    await closeRef.set({ lastError: error instanceof Error ? error.message : "Close failed" }, { merge: true }).catch(() => {});
    throw error;
  }
}

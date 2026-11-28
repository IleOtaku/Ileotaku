import { NextResponse } from "next/server";
import { authenticate, adminDb, handle } from "@/lib/server/firebaseAdmin";
import { CREATOR_BALANCES, LEDGER_ENTRIES, readBalance } from "@/lib/server/creatorLedger";
import { aggregateVerifiedRevenue, type VerifiedRevenueEntry } from "@/lib/server/revenue";
import { PAYOUT_RUNS, payoutsEnabled } from "@/lib/server/payoutRuns";
import { PLATINUM_POOL_CLOSES, PLATINUM_REVENUE } from "@/lib/server/platinumPool";
import { MIN_PAYOUT_KOBO, periodBounds, periodKeyOf, recentPeriods } from "@/lib/earningsConfig";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function monthCash(items: VerifiedRevenueEntry[], period: string) {
  const r = aggregateVerifiedRevenue(items.filter((t) => typeof t.createdAt === "string" && t.createdAt.startsWith(period)));
  return { coinsKobo: Math.round(r.coinsNGN * 100), platinumKobo: Math.round(r.platinumNGN * 100), otherKobo: Math.round(r.otherNGN * 100), totalKobo: Math.round(r.allTimeNGN * 100), count: r.transactionCount };
}

/** GET → the accountant's single source for the Overview tab: verified cash in (this/last month),
 * processed refunds, creator earnings accrued this month by source, what is owed right now, the
 * open payout run, and Platinum pool status. Every figure is server-computed in integer kobo. */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "accountant");
    const db = adminDb();
    const [thisMonth, lastMonth] = recentPeriods(2);
    const since = periodBounds(lastMonth).start.toISOString();

    const [txSnap, refundSnap, balanceSnap, entrySnap, openRunSnap, lastClose, platinumThisMonth] = await Promise.all([
      db.collectionGroup("transactions").where("createdAt", ">=", since).get(),
      db.collection("paystackRefunds").where("status", "==", "processed").get(),
      db.collection(CREATOR_BALANCES).get(),
      db.collectionGroup(LEDGER_ENTRIES).where("period", "==", thisMonth).get(),
      db.collection(PAYOUT_RUNS).where("status", "in", ["preparing", "pending_approval", "sending", "processing"]).limit(5).get(),
      db.collection(PLATINUM_POOL_CLOSES).doc(lastMonth).get(),
      db.collection(PLATINUM_REVENUE).where("period", "==", thisMonth).get(),
    ]);
    const items = txSnap.docs.map((d) => d.data() as VerifiedRevenueEntry);

    const refundsKobo = (period: string) => refundSnap.docs
      .map((d) => d.data())
      .filter((r) => typeof r.updatedAt === "string" && r.updatedAt.startsWith(period) && Number.isSafeInteger(r.amountKobo))
      .reduce((s, r) => s + (r.amountKobo as number), 0);

    const accrued = { chapterUnlockKobo: 0, tipKobo: 0, platinumKobo: 0, adjustmentKobo: 0, paidOutKobo: 0, returnedKobo: 0 };
    entrySnap.forEach((d) => {
      const e = d.data();
      const a = Number.isSafeInteger(e.amountKobo) ? (e.amountKobo as number) : 0;
      if (e.type === "chapter_unlock") accrued.chapterUnlockKobo += a;
      else if (e.type === "tip") accrued.tipKobo += a;
      else if (e.type === "platinum_pool") accrued.platinumKobo += a;
      else if (e.type === "adjustment" || e.type === "clawback") accrued.adjustmentKobo += a;
      else if (e.type === "payout" || e.type === "payout_direct") accrued.paidOutKobo += -a;
      else if (e.type === "payout_returned") accrued.returnedKobo += a;
    });

    const owed = { availableKobo: 0, reservedKobo: 0, creatorsOwed: 0, creatorsPayable: 0, belowMinimumKobo: 0 };
    balanceSnap.forEach((d) => {
      const b = readBalance(d.id, d.data());
      owed.availableKobo += b.availableKobo;
      owed.reservedKobo += b.reservedKobo;
      if (b.availableKobo > 0) owed.creatorsOwed++;
      if (b.availableKobo >= MIN_PAYOUT_KOBO) owed.creatorsPayable++;
      else if (b.availableKobo > 0) owed.belowMinimumKobo += b.availableKobo;
    });

    const cashThis = monthCash(items, thisMonth);
    const creatorEarnedKobo = accrued.chapterUnlockKobo + accrued.tipKobo + accrued.platinumKobo + accrued.adjustmentKobo;
    return NextResponse.json({
      success: true,
      periods: { thisMonth, lastMonth },
      cash: { thisMonth: cashThis, lastMonth: monthCash(items, lastMonth) },
      refunds: { thisMonthKobo: refundsKobo(thisMonth), lastMonthKobo: refundsKobo(lastMonth) },
      accruedThisMonth: { ...accrued, creatorEarnedKobo },
      platformMarginThisMonthKobo: cashThis.totalKobo - refundsKobo(thisMonth) - creatorEarnedKobo,
      owed,
      openRuns: openRunSnap.docs.map((d) => ({ id: d.id, status: d.data().status, totalKobo: d.data().totalKobo, creatorCount: d.data().creatorCount })),
      platinum: {
        lastMonthClose: lastClose.exists ? lastClose.data() : null,
        thisMonthRecognisedKobo: platinumThisMonth.docs.reduce((s, d) => s + (Number.isSafeInteger(d.data().amountKobo) ? d.data().amountKobo as number : 0), 0),
      },
      payoutsEnabled: payoutsEnabled(),
      minimumPayoutKobo: MIN_PAYOUT_KOBO,
      generatedAt: new Date().toISOString(),
      generatedFor: periodKeyOf(new Date()),
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

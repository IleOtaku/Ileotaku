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
 * processed refunds, creator earnings accrued this month by source, what is owed right now (to
 * creators, and to buyers as unspent coins), the open payout run, and Platinum pool status. Every
 * figure is server-computed in integer kobo. */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "accountant");
    const db = adminDb();
    const [thisMonth, lastMonth] = recentPeriods(2);
    const since = periodBounds(lastMonth).start.toISOString();

    const [txSnap, refundSnap, balanceSnap, entrySnap, openRunSnap, lastClose, platinumThisMonth, walletControlSnap] = await Promise.all([
      db.collectionGroup("transactions").where("createdAt", ">=", since).get(),
      db.collection("paystackRefunds").where("status", "==", "processed").get(),
      db.collection(CREATOR_BALANCES).get(),
      db.collectionGroup(LEDGER_ENTRIES).where("period", "==", thisMonth).get(),
      db.collection(PAYOUT_RUNS).where("status", "in", ["preparing", "pending_approval", "sending", "processing"]).limit(5).get(),
      db.collection(PLATINUM_POOL_CLOSES).doc(lastMonth).get(),
      db.collection(PLATINUM_REVENUE).where("period", "==", thisMonth).get(),
      db.collection("coinWalletControls").get(),
    ]);
    const items = txSnap.docs.map((d) => d.data() as VerifiedRevenueEntry);

    const refundsKobo = (period: string) => refundSnap.docs
      .map((d) => d.data())
      .filter((r) => typeof r.updatedAt === "string" && r.updatedAt.startsWith(period) && Number.isSafeInteger(r.amountKobo))
      .reduce((s, r) => s + (r.amountKobo as number), 0);

    const accrued = { chapterUnlockKobo: 0, tipKobo: 0, giftKobo: 0, stickerKobo: 0, packKobo: 0, platinumKobo: 0, adjustmentKobo: 0, paidOutKobo: 0, returnedKobo: 0 };
    entrySnap.forEach((d) => {
      const e = d.data();
      const a = Number.isSafeInteger(e.amountKobo) ? (e.amountKobo as number) : 0;
      if (e.type === "chapter_unlock" || e.type === "episode_unlock") accrued.chapterUnlockKobo += a;
      else if (e.type === "tip") accrued.tipKobo += a;
      else if (e.type === "gift") accrued.giftKobo += a;
      else if (e.type === "sticker_sale") accrued.stickerKobo += a;
      else if (e.type === "flair_pack_sale") accrued.packKobo += a;
      else if (e.type === "platinum_pool" || e.type === "platinum_credit") accrued.platinumKobo += a;
      else if (e.type === "adjustment" || e.type === "clawback") accrued.adjustmentKobo += a;
      else if (e.type === "payout" || e.type === "payout_direct") accrued.paidOutKobo += -a;
      else if (e.type === "payout_returned") accrued.returnedKobo += a;
    });

    const owed = { availableKobo: 0, reservedKobo: 0, pendingKobo: 0, creatorsOwed: 0, creatorsPayable: 0, belowMinimumKobo: 0 };
    balanceSnap.forEach((d) => {
      const b = readBalance(d.id, d.data());
      owed.availableKobo += b.availableKobo;
      owed.reservedKobo += b.reservedKobo;
      owed.pendingKobo += b.pendingKobo;
      if (b.availableKobo > 0) owed.creatorsOwed++;
      if (b.availableKobo >= MIN_PAYOUT_KOBO) owed.creatorsPayable++;
      else if (b.availableKobo > 0) owed.belowMinimumKobo += b.availableKobo;
    });

    // Coins bought but not yet spent are a LIABILITY, not income: the platform owes those buyers
    // chapters/items. Valued at their verified naira cost basis (private wallet controls).
    const coinLiability = { kobo: 0, coins: 0, wallets: 0 };
    walletControlSnap.forEach((d) => {
      const c = d.data();
      const basis = typeof c.paidCoinCostBasisNGN === "number" && Number.isFinite(c.paidCoinCostBasisNGN) ? c.paidCoinCostBasisNGN : 0;
      const coins = typeof c.pricedPaidCoins === "number" && Number.isFinite(c.pricedPaidCoins) ? c.pricedPaidCoins : 0;
      if (basis > 0 || coins > 0) {
        coinLiability.kobo += Math.round(basis * 100);
        coinLiability.coins += coins;
        coinLiability.wallets++;
      }
    });

    const cashThis = monthCash(items, thisMonth);

    // Revenue RECOGNISED this month (accrual basis): coins count when spent, at their verified
    // naira cost basis; Platinum by the month it covers (coin-funded Platinum is counted there, not
    // as a coin spend, so it is never double-counted); cash-only items when paid.
    let coinSpendKobo = 0;
    for (const t of txSnap.docs) {
      const d = t.data();
      if (d.serverVerified !== true || d.type !== "spend" || d.coinAccountingVersion !== 2 || d.category === "platinum") continue;
      if (typeof d.createdAt !== "string" || !d.createdAt.startsWith(thisMonth)) continue;
      if (typeof d.cashEligibleValueNGN === "number" && Number.isFinite(d.cashEligibleValueNGN)) coinSpendKobo += Math.round(d.cashEligibleValueNGN * 100);
    }
    const platinumRecognisedKobo = platinumThisMonth.docs.reduce((sum, d) => sum + (Number.isSafeInteger(d.data().amountKobo) ? d.data().amountKobo as number : 0), 0);
    const recognisedKobo = coinSpendKobo + platinumRecognisedKobo + cashThis.otherKobo;
    const creatorEarnedKobo = accrued.chapterUnlockKobo + accrued.tipKobo + accrued.giftKobo + accrued.stickerKobo + accrued.packKobo + accrued.platinumKobo + accrued.adjustmentKobo;
    return NextResponse.json({
      success: true,
      periods: { thisMonth, lastMonth },
      cash: { thisMonth: cashThis, lastMonth: monthCash(items, lastMonth) },
      refunds: { thisMonthKobo: refundsKobo(thisMonth), lastMonthKobo: refundsKobo(lastMonth) },
      accruedThisMonth: { ...accrued, creatorEarnedKobo },
      recognisedThisMonth: { coinSpendKobo, platinumKobo: platinumRecognisedKobo, otherKobo: cashThis.otherKobo, totalKobo: recognisedKobo },
      platformMarginThisMonthKobo: recognisedKobo - refundsKobo(thisMonth) - creatorEarnedKobo,
      owed,
      coinLiability,
      openRuns: openRunSnap.docs.map((d) => ({ id: d.id, status: d.data().status, totalKobo: d.data().totalKobo, creatorCount: d.data().creatorCount })),
      platinum: {
        lastMonthClose: lastClose.exists ? lastClose.data() : null,
        thisMonthRecognisedKobo: platinumRecognisedKobo,
      },
      payoutsEnabled: await payoutsEnabled(db),
      minimumPayoutKobo: MIN_PAYOUT_KOBO,
      generatedAt: new Date().toISOString(),
      generatedFor: periodKeyOf(new Date()),
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

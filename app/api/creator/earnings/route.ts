import { NextResponse } from "next/server";
import { MIN_PAYOUT_KOBO, isValidPeriod, periodKeyOf } from "@/lib/earningsConfig";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { CREATOR_BALANCES, LEDGER_ENTRIES, matureCreatorEarnings, nextMaturity, readBalance, readWorkEarnings } from "@/lib/server/creatorLedger";
import { bankHoldReason, payoutsEnabled } from "@/lib/server/payoutRuns";
import { EARNINGS_HOLD_DAYS } from "@/lib/earningsConfig";

export const dynamic = "force-dynamic";

/**
 * GET [?period=YYYY-MM] → the CALLER's own creator earnings (never anyone else's): balance,
 * the month's earnings by source, Platinum reads recorded so far this month, and recent ledger
 * activity. Reads a handful of the caller's own documents — no platform-wide scans.
 *
 * `earnings.totalNetNGN` is kept for older dashboard widgets.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const requested = new URL(request.url).searchParams.get("period");
    const current = periodKeyOf(new Date());
    const period = requested ?? current;
    if (!isValidPeriod(period) || period > current) throw new HttpError(400, "Choose a valid month.");

    const db = adminDb();
    const balanceDoc = db.collection(CREATOR_BALANCES).doc(caller.uid);
    // Release anything whose hold period has ended, so the balance shown is current.
    await matureCreatorEarnings(db, { uid: caller.uid }).catch(() => 0);
    const [balanceSnap, periodEntries, recentEntries, bankSnap, nextAvailableAt] = await Promise.all([
      balanceDoc.get(),
      balanceDoc.collection(LEDGER_ENTRIES).where("period", "==", period).get(),
      balanceDoc.collection(LEDGER_ENTRIES).orderBy("createdAt", "desc").limit(30).get(),
      db.collection("users").doc(caller.uid).collection("payoutDetails").doc("bank").get(),
      nextMaturity(db, caller.uid).catch(() => null),
    ]);
    let platinumCredits = 0;

    const summary = { chapterUnlockKobo: 0, tipKobo: 0, giftKobo: 0, stickerKobo: 0, packKobo: 0, platinumKobo: 0, adjustmentKobo: 0, totalKobo: 0 };
    periodEntries.forEach((d) => {
      const e = d.data();
      const a = Number.isSafeInteger(e.amountKobo) ? (e.amountKobo as number) : 0;
      if (e.type === "chapter_unlock" || e.type === "episode_unlock") summary.chapterUnlockKobo += a;
      else if (e.type === "tip") summary.tipKobo += a;
      else if (e.type === "gift") summary.giftKobo += a;
      else if (e.type === "sticker_sale") summary.stickerKobo += a;
      else if (e.type === "flair_pack_sale") summary.packKobo += a;
      else if (e.type === "platinum_pool") summary.platinumKobo += a;
      else if (e.type === "platinum_credit") {
        summary.platinumKobo += a;
        platinumCredits += Number.isSafeInteger(e.refs?.credits) ? (e.refs.credits as number) : 0;
      }
      else if (e.type === "adjustment" || e.type === "clawback") summary.adjustmentKobo += a;
      else return;
      summary.totalKobo += a;
    });

    return NextResponse.json({
      success: true,
      period,
      balance: readBalance(caller.uid, balanceSnap.data()),
      workEarnedKobo: readWorkEarnings(balanceSnap.data()),
      summary,
      platinumCredits,
      holdDays: EARNINGS_HOLD_DAYS,
      nextAvailableAt,
      recentEntries: recentEntries.docs.map((d) => ({ id: d.id, ...d.data() })),
      minimumPayoutKobo: MIN_PAYOUT_KOBO,
      payoutHold: bankHoldReason(bankSnap.data()),
      payoutsEnabled: await payoutsEnabled(db),
      earnings: { totalNetNGN: summary.totalKobo / 100 },
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

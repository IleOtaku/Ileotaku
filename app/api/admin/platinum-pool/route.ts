import { NextResponse } from "next/server";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { closableAt, closePlatinumPeriod, PLATINUM_POOL_CLOSES, PLATINUM_READ_RECEIPTS, PLATINUM_REVENUE } from "@/lib/server/platinumPool";
import { isValidPeriod } from "@/lib/earningsConfig";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** GET ?period=YYYY-MM → close record, or a live preview (recognised revenue, receipts) if open. */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "accountant");
    const period = new URL(request.url).searchParams.get("period");
    if (!isValidPeriod(period)) throw new HttpError(400, "Choose a valid month.");
    const db = adminDb();
    const [close, revenue, receipts] = await Promise.all([
      db.collection(PLATINUM_POOL_CLOSES).doc(period).get(),
      db.collection(PLATINUM_REVENUE).where("period", "==", period).get(),
      db.collection(PLATINUM_READ_RECEIPTS).where("period", "==", period).count().get(),
    ]);
    const recognisedKobo = revenue.docs.reduce((s, d) => s + (Number.isSafeInteger(d.data().amountKobo) ? d.data().amountKobo as number : 0), 0);
    return NextResponse.json({
      success: true,
      period,
      close: close.exists ? close.data() : null,
      preview: { recognisedKobo, subscriberCount: new Set(revenue.docs.map((d) => d.data().uid)).size, readReceipts: receipts.data().count },
      closableAt: new Date(closableAt(period)).toISOString(),
    }, { headers: { "Cache-Control": "no-store" } });
  });
}

/** POST { period } → close a finished month and post each creator's pool share (idempotent). */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "accountant");
    const { period } = (await request.json().catch(() => ({}))) as { period?: unknown };
    if (!isValidPeriod(period)) throw new HttpError(400, "Choose a valid month.");
    return NextResponse.json({ success: true, close: await closePlatinumPeriod(adminDb(), period, caller.uid) });
  });
}

import { NextResponse } from "next/server";
import { calculateCreatorEarnings } from "@/lib/earnings";
import { periodBounds, periodKeyOf } from "@/lib/earningsConfig";
import { authenticate, handle } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET -> the CALLER's own estimated earnings so far this month (never anyone else's). Powers the
 * "This month" figure on the creator's Payout tab, and (with `?period=YYYY-MM`) the Analytics
 * dashboard's this-month-vs-last-month comparison — any other period is computed the same way,
 * still scoped to the caller. */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const requestedPeriod = new URL(request.url).searchParams.get("period");
    const period = requestedPeriod ?? periodKeyOf(new Date());
    const { start, end } = periodBounds(period);
    const earnings = await calculateCreatorEarnings(caller.uid, start, end);
    return NextResponse.json({ success: true, period, earnings });
  });
}

import { NextResponse } from "next/server";
import { adminDb, authenticate, handle } from "@/lib/server/firebaseAdmin";
import { actorOf } from "@/lib/server/financeActor";
import { PAYOUT_ON_PHRASE, getPayoutSwitch, recentSwitchChanges, setPayoutSwitch } from "@/lib/server/payoutSwitch";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

/** GET → the payout switch and its recent changes. Accountant or Super Admin. */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "accountant");
    const db = adminDb();
    const [state, history] = await Promise.all([getPayoutSwitch(db), recentSwitchChanges(db)]);
    return NextResponse.json({ success: true, ...state, history, confirmPhrase: PAYOUT_ON_PHRASE }, { headers });
  });
}

/** POST { enabled, note?, confirm? } → Super Admin turns creator payouts on or off. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "super");
    const body = (await request.json().catch(() => ({}))) as { enabled?: unknown; note?: unknown; confirm?: unknown };
    const state = await setPayoutSwitch(adminDb(), actorOf(caller), body);
    return NextResponse.json({ success: true, ...state }, { headers });
  });
}

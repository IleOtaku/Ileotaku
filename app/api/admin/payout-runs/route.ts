import { NextResponse } from "next/server";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { actorOf } from "@/lib/server/financeActor";
import { closeRunWithoutSending, listRuns, payoutsEnabled, prepareRun, reconcileRun, sendRun } from "@/lib/server/payoutRuns";
import { MIN_PAYOUT_KOBO } from "@/lib/earningsConfig";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** GET → recent payout runs (newest first) plus server switches. Accountant or Super Admin. */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "accountant");
    const runs = await listRuns(adminDb());
    return NextResponse.json({ success: true, runs, payoutsEnabled: await payoutsEnabled(adminDb()), minimumPayoutKobo: MIN_PAYOUT_KOBO }, { headers: { "Cache-Control": "no-store" } });
  });
}

/**
 * POST { action, runId?, note? }
 *  - prepare   (Accountant / Super Admin): build a run from creator balances, reserving each amount.
 *  - cancel    (preparer / Super Admin): release a pending run's reservations.
 *  - reject    (Super Admin): release with a note back to finance.
 *  - send      (Super Admin who did not prepare it): pay through Paystack.
 *  - reconcile (Accountant / Super Admin): ask Paystack for the state of in-flight transfers.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "accountant");
    const actor = actorOf(caller);
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; runId?: unknown; note?: unknown };
    const runId = typeof body.runId === "string" ? body.runId : "";
    const note = typeof body.note === "string" ? body.note : "";
    const db = adminDb();
    switch (body.action) {
      case "prepare": return NextResponse.json({ success: true, run: await prepareRun(db, actor, note) });
      case "cancel": return NextResponse.json({ success: true, run: await closeRunWithoutSending(db, actor, runId, "cancel", note) });
      case "reject": return NextResponse.json({ success: true, run: await closeRunWithoutSending(db, actor, runId, "reject", note) });
      case "send": return NextResponse.json({ success: true, run: await sendRun(db, actor, runId) });
      case "reconcile": return NextResponse.json({ success: true, run: await reconcileRun(db, runId) });
      default: throw new HttpError(400, "Unknown payout action.");
    }
  });
}

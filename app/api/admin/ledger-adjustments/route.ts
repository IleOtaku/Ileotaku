import { NextResponse } from "next/server";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { actorOf } from "@/lib/server/financeActor";
import { decideAdjustment, listAdjustments, proposeAdjustment } from "@/lib/server/ledgerAdjustments";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "accountant");
    return NextResponse.json({ success: true, adjustments: await listAdjustments(adminDb()) }, { headers: { "Cache-Control": "no-store" } });
  });
}

/** POST { action: "propose", uid, amountKobo, reason } | { action: "approve" | "reject", id, note? } */
export async function POST(request: Request) {
  return handle(async () => {
    const actor = actorOf(await authenticate(request, "accountant"));
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const db = adminDb();
    if (body.action === "propose") return NextResponse.json({ success: true, adjustment: await proposeAdjustment(db, actor, body) });
    if (body.action === "approve" || body.action === "reject") {
      return NextResponse.json({ success: true, adjustment: await decideAdjustment(db, actor, body.id, body.action === "approve", body.note) });
    }
    throw new HttpError(400, "Unknown adjustment action.");
  });
}

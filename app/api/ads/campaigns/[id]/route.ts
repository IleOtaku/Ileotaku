import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { assertNotOnHold, rateExceeded } from "@/lib/server/antiCheat";
import { assertCampaignId, campaignReport, ownerAction, updateCampaign } from "@/lib/server/adCampaigns";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET → the campaign with 30 days of daily stats and its funding history (owner only). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = assertCampaignId((await params).id);
    const caller = await authenticate(request, "user");
    const url = new URL(request.url);
    const days = Math.min(90, Math.max(7, Number(url.searchParams.get("days")) || 30));
    const report = await campaignReport(adminDb(), id, caller.uid, days);
    return NextResponse.json({ success: true, ...report }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

/** POST { action: "update", campaign } | { action: "submit" | "pause" | "resume" | "end" } (owner only). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = assertCampaignId((await params).id);
    const caller = await authenticate(request, "user");
    assertNotOnHold(caller.profile);
    if (rateExceeded(`${caller.uid}:ad-edit`, 60, 60 * 60_000)) throw new HttpError(429, "Slow down a little and try again later.");
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; campaign?: unknown };
    const db = adminDb();
    const campaign = body.action === "update"
      ? await updateCampaign(db, id, caller.uid, body.campaign)
      : await ownerAction(db, id, caller.uid, String(body.action ?? ""));
    return NextResponse.json({ success: true, campaign });
  });
}

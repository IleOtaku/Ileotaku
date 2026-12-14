import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { adMoneySummary, adminAction, adminList, assertCampaignId, campaignReport } from "@/lib/server/adCampaigns";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Admin side of ÍléOtaku Ads.
 * GET ?view=review | all | summary | report&id=  (admins; summary is also open to accountants)
 * POST { id, action: "approve" | "reject" | "pause", note }            any admin
 * POST { id, action: "credit", amountKobo, reference, note }             Super Admin: budget paid by transfer
 * POST { id, action: "refund", note }                                     Super Admin: end + return unspent budget
 */
export async function GET(request: Request) {
  return handle(async () => {
    const url = new URL(request.url);
    const view = url.searchParams.get("view") ?? "review";
    const db = adminDb();
    if (view === "summary") {
      await authenticate(request, "accountant");
      return NextResponse.json({ success: true, summary: await adMoneySummary(db) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const caller = await authenticate(request, "user");
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Admins only.");
    if (view === "report") {
      const report = await campaignReport(db, assertCampaignId(url.searchParams.get("id")), null, 30);
      return NextResponse.json({ success: true, ...report }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const campaigns = await adminList(db, view === "all" ? "all" : "review");
    return NextResponse.json({ success: true, campaigns }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => ({}))) as { id?: unknown; action?: unknown; note?: unknown; amountKobo?: unknown; reference?: unknown };
    const action = String(body.action ?? "");
    const money = action === "credit" || action === "refund";
    const caller = await authenticate(request, money ? "super" : "user");
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Admins only.");
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
    const campaign = await adminAction(adminDb(), caller.uid, assertCampaignId(body.id), action, note,
      body.amountKobo === undefined ? undefined : Number(body.amountKobo), typeof body.reference === "string" ? body.reference : undefined);
    return NextResponse.json({ success: true, campaign });
  });
}

import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { assertNotOnHold, rateExceeded } from "@/lib/server/antiCheat";
import { createCampaign, listOwnCampaigns } from "@/lib/server/adCampaigns";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET → the caller's ad campaigns (ÍléOtaku Ads, lib/adsConfig.ts). */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const campaigns = await listOwnCampaigns(adminDb(), caller.uid);
    return NextResponse.json({ success: true, campaigns }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

/** POST { campaign } → creates a draft campaign at today's rate card. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    assertNotOnHold(caller.profile);
    if (caller.profile.isBanned === true) throw new HttpError(403, "This account can't run ads.");
    if (rateExceeded(`${caller.uid}:ad-create`, 10, 60 * 60_000)) throw new HttpError(429, "Slow down a little and try again later.");
    const body = (await request.json().catch(() => ({}))) as { campaign?: unknown };
    const name = typeof caller.profile.displayName === "string" ? caller.profile.displayName : typeof caller.profile.username === "string" ? caller.profile.username : "";
    const campaign = await createCampaign(adminDb(), caller.uid, name, body.campaign);
    return NextResponse.json({ success: true, campaign });
  });
}

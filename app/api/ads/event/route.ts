import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { rateExceeded } from "@/lib/server/antiCheat";
import { recordAdEvent, viewerKey } from "@/lib/server/adCampaigns";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST { token, kind: "impression" | "click" } → records a viewable impression or a click for an
 * ad from /api/ads/serve. The token is signed and tied to the viewer it was served to, so events
 * can't be forged or replayed; each counts once. Always answers 200 with { counted } so a slot
 * never retries, and a click always gets the advertiser's link back.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = request.headers.get("authorization") ? await authenticate(request, "user").catch(() => null) : null;
    const viewer = viewerKey(caller?.uid ?? null, request);
    const body = (await request.json().catch(() => ({}))) as { token?: unknown; kind?: unknown };
    const kind = body.kind === "click" ? "click" : body.kind === "impression" ? "impression" : null;
    if (!kind) throw new HttpError(400, "Unknown event.");
    if (rateExceeded(`${viewer}:ad-${kind}`, kind === "click" ? 20 : 120, 60_000)) {
      return NextResponse.json({ success: true, counted: false, reason: "rate" });
    }
    const result = await recordAdEvent(adminDb(), body.token, kind, viewer);
    return NextResponse.json({ success: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  });
}

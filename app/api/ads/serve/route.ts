import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { rateExceeded } from "@/lib/server/antiCheat";
import { serveAd, viewerKey } from "@/lib/server/adCampaigns";
import { AD_PLACEMENTS, type AdPlacement } from "@/lib/adsConfig";
import { isAdsFree } from "@/lib/ads";
import { GENRES } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST { placement, genres?, exclude? } → { ad } for one ad slot, or { ad: null } when no paid
 * campaign fits (the slot then shows an ÍléOtaku house promo). Signed-out visitors may call it;
 * a signed-in Platinum / Oba / ad-free account always gets null.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = request.headers.get("authorization") ? await authenticate(request, "user").catch(() => null) : null;
    const none = () => NextResponse.json({ success: true, ad: null }, { headers: { "Cache-Control": "private, no-store" } });
    if (caller && isAdsFree(caller.profile as Parameters<typeof isAdsFree>[0])) return none();
    const viewer = viewerKey(caller?.uid ?? null, request);
    if (rateExceeded(`${viewer}:ad-serve`, 120, 60_000)) throw new HttpError(429, "Too many requests.");
    const body = (await request.json().catch(() => ({}))) as { placement?: unknown; genres?: unknown; exclude?: unknown };
    const placement = AD_PLACEMENTS.find((p) => p.id === body.placement)?.id as AdPlacement | undefined;
    if (!placement) throw new HttpError(400, "Unknown placement.");
    const genres = Array.isArray(body.genres) ? GENRES.filter((g) => (body.genres as unknown[]).includes(g)) : [];
    const exclude = Array.isArray(body.exclude) ? body.exclude.filter((x): x is string => typeof x === "string").slice(0, 10) : [];
    const ad = await serveAd(adminDb(), { placement, genres, viewer, viewerUid: caller?.uid ?? null, exclude });
    return NextResponse.json({ success: true, ad }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { rateExceeded } from "@/lib/server/antiCheat";
import { viewerMaturity } from "@/lib/contentRatings";
import { assertId, loadSeries, recordProgress, setFollow } from "@/lib/server/shortSeries";
import { assertNotOnHold, guardRate } from "@/lib/server/antiCheat";
import { partPlayback, pricePart, unlockPart } from "@/lib/server/paidShorts";

export const dynamic = "force-dynamic";

/** GET → the series, its parts in order (full posts for the player) and, signed in, your progress. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = assertId((await params).id, "series");
    const caller = request.headers.get("authorization") ? await authenticate(request, "user") : undefined;
    const data = await loadSeries(adminDb(), id, caller?.uid, viewerMaturity(caller?.profile ?? null), caller?.profile);
    return NextResponse.json({ success: true, ...data }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

/**
 * POST { action: "playback", postId } (signed out too) → a signed, expiring link for a paid part.
 * Signed in: { action: "follow" | "unfollow" }, { action: "progress", part },
 * { action: "unlock", postId, method }, and for the owner { action: "price", postId, coins }.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = assertId((await params).id, "series");
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const db = adminDb();
    if (body.action === "playback") {
      const viewer = request.headers.get("authorization") ? await authenticate(request, "user") : null;
      if (viewer && rateExceeded(`${viewer.uid}:series-playback`, 60, 60_000)) throw new HttpError(429, "Slow down a little and try again in a moment.");
      try {
        const link = await partPlayback(db, viewer, body.postId);
        return NextResponse.json({ success: true, ...link }, { headers: { "Cache-Control": "private, no-store" } });
      } catch (e) {
        const price = (e as { price?: number }).price;
        if (e instanceof HttpError && typeof price === "number")
          return NextResponse.json({ success: false, locked: true, price, message: e.message }, { status: e.status, headers: { "Cache-Control": "private, no-store" } });
        throw e;
      }
    }
    const caller = await authenticate(request, "user");
    if (rateExceeded(`${caller.uid}:series-view`, 240, 60_000)) throw new HttpError(429, "Slow down a little and try again in a moment.");
    if (body.action === "unlock") {
      assertNotOnHold(caller.profile);
      await guardRate(caller.uid, "unlock", "series/unlock");
      const result = await unlockPart(db, caller, body.postId, body.method === "credits" ? "credits" : "coins");
      return NextResponse.json(result);
    }
    if (body.action === "price") {
      const result = await pricePart(db, caller, id, body.postId, body.coins);
      return NextResponse.json({ success: true, ...result });
    }
    if (body.action === "follow" || body.action === "unfollow") {
      const following = await setFollow(db, caller.uid, id, body.action === "follow");
      return NextResponse.json({ success: true, following });
    }
    if (body.action === "progress") {
      const viewer = await recordProgress(db, caller.uid, id, Number(body.part));
      return NextResponse.json({ success: true, viewer });
    }
    throw new HttpError(400, "Unknown action.");
  });
}

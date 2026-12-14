import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { rateExceeded } from "@/lib/server/antiCheat";
import { viewerMaturity } from "@/lib/contentRatings";
import { assertId, loadSeries, recordProgress, setFollow } from "@/lib/server/shortSeries";

export const dynamic = "force-dynamic";

/** GET → the series, its parts in order (full posts for the player) and, signed in, your progress. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = assertId((await params).id, "series");
    const caller = request.headers.get("authorization") ? await authenticate(request, "user") : undefined;
    const data = await loadSeries(adminDb(), id, caller?.uid, viewerMaturity(caller?.profile ?? null));
    return NextResponse.json({ success: true, ...data }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

/** POST (signed in): { action: "follow" | "unfollow" } or { action: "progress", part }. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const id = assertId((await params).id, "series");
    const caller = await authenticate(request, "user");
    if (rateExceeded(`${caller.uid}:series-view`, 240, 60_000)) throw new HttpError(429, "Slow down a little and try again in a moment.");
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const db = adminDb();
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

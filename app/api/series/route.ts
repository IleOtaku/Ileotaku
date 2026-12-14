import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { assertNotOnHold, rateExceeded } from "@/lib/server/antiCheat";
import { assertId, attachPart, createSeries, listCreatorSeries, updateSeries } from "@/lib/server/shortSeries";

export const dynamic = "force-dynamic";

/** GET ?owner=<uid> → that creator's series (public). */
export async function GET(request: Request) {
  return handle(async () => {
    const owner = assertId(new URL(request.url).searchParams.get("owner"), "creator");
    const series = await listCreatorSeries(adminDb(), owner);
    return NextResponse.json({ success: true, series }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

/**
 * POST (signed in), one of:
 *   { action: "create", title, description?, aiGenerated? }   → { series }
 *   { action: "attach", seriesId, postId }                    → { part, series }
 *   { action: "update", seriesId, title?, description?, complete? } → { series }
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    assertNotOnHold(caller.profile);
    if (rateExceeded(`${caller.uid}:series`, 60, 60_000)) throw new HttpError(429, "Slow down a little and try again in a moment.");
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const db = adminDb();
    if (body.action === "create") {
      const series = await createSeries(db, {
        uid: caller.uid,
        displayName: String(caller.profile.displayName ?? "Creator"),
        handle: typeof caller.profile.handle === "string" ? caller.profile.handle : null,
      }, { title: body.title, description: body.description, aiGenerated: body.aiGenerated });
      return NextResponse.json({ success: true, series });
    }
    if (body.action === "attach") {
      const result = await attachPart(db, caller.uid, assertId(body.seriesId, "series"), assertId(body.postId, "post"));
      return NextResponse.json({ success: true, ...result });
    }
    if (body.action === "update") {
      const series = await updateSeries(db, caller.uid, assertId(body.seriesId, "series"), body);
      return NextResponse.json({ success: true, series });
    }
    throw new HttpError(400, "Unknown action.");
  });
}

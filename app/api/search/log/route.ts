import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { logSearch, logSearchClick } from "@/lib/server/feedSearchServer";

export const dynamic = "force-dynamic";

/**
 * POST { q } → a signed-in user searched q (feeds autocomplete and trending, once per person).
 * POST { q, postId } → they opened that video from q's results (feeds its "Others searched for").
 * Signed-in only, so suggestions come from real accounts.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const body = (await request.json().catch(() => ({}))) as { q?: unknown; postId?: unknown };
    if (typeof body.q !== "string" || !body.q.trim() || body.q.length > 80) throw new HttpError(400, "Unknown search.");
    const db = adminDb();
    if (body.postId !== undefined) {
      if (typeof body.postId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(body.postId)) throw new HttpError(400, "Unknown post.");
      await logSearchClick(db, caller.uid, body.q, body.postId);
    } else {
      await logSearch(db, caller.uid, body.q);
    }
    return NextResponse.json({ success: true });
  });
}

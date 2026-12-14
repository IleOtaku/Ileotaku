import { NextResponse } from "next/server";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { rateExceeded } from "@/lib/server/antiCheat";
import { loadQueue, moderatePost, recentDecisions } from "@/lib/server/contentModeration";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Content moderators: Super Admins and sub-admins (not accountants or technical admins). */
async function moderator(request: Request) {
  const caller = await authenticate(request);
  const type = caller.profile.adminType;
  if (caller.profile.isAdmin !== true || !(type === undefined || type === "super" || type === "sub"))
    throw new HttpError(403, "Content moderators only.");
  return caller;
}

/** GET ?view=queue (default) | history → the content-ratings moderation queue (lib/server/contentModeration.ts). */
export async function GET(request: Request) {
  return handle(async () => {
    await moderator(request);
    const view = new URL(request.url).searchParams.get("view");
    const db = adminDb();
    const headers = { "Cache-Control": "private, no-store" };
    if (view === "history") return NextResponse.json({ success: true, decisions: await recentDecisions(db) }, { headers });
    return NextResponse.json({ success: true, ...(await loadQueue(db)) }, { headers });
  });
}

/** POST { postId, action: approve | rerate | remove | restore | dismiss, maturity?, note? }. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await moderator(request);
    if (rateExceeded(`${caller.uid}:moderation`, 120, 60_000)) throw new HttpError(429, "Slow down a little.");
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const db = adminDb();
    if (typeof body.postId === "string") {
      const post = await db.collection("creatorFeed").doc(body.postId).get().catch(() => null);
      if (post?.data()?.uid === caller.uid) throw new HttpError(403, "Another moderator has to review your own post.");
    }
    const name = typeof caller.profile.displayName === "string" ? caller.profile.displayName : "Moderator";
    const result = await moderatePost(db, { uid: caller.uid, name }, { postId: body.postId, action: body.action, maturity: body.maturity, note: body.note });
    return NextResponse.json({ success: true, ...result });
  });
}

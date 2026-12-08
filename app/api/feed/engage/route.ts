import { guardRate } from "@/lib/server/antiCheat";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { countAudience } from "@/lib/server/monetization";

export const dynamic = "force-dynamic";

const KINDS = ["view", "watch", "complete", "replay", "share", "profileVisit"] as const;
type Kind = (typeof KINDS)[number];
const MAX_REPLAYS_PER_VIEWER = 3;

/**
 * POST { postId, kind, seconds? } → records one viewer's engagement with a feed post. The For You
 * ranking reads these counters, so they are written only here: each viewer counts once per action
 * (one view, one completion, one share, one profile visit, up to three replays) and watch time is
 * capped per viewer by the video's length. Authors engaging with their own posts are not counted.
 * Per-viewer state lives in creatorFeed/{postId}/engagement/{uid}, which clients cannot read or write.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    await guardRate(caller.uid, "engage", "feed/engage");
    const body = (await request.json().catch(() => ({}))) as { postId?: unknown; kind?: unknown; seconds?: unknown };
    if (typeof body.postId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(body.postId)) throw new HttpError(400, "Unknown post.");
    if (!KINDS.includes(body.kind as Kind)) throw new HttpError(400, "Unknown engagement.");
    const kind = body.kind as Kind;
    const seconds = typeof body.seconds === "number" && Number.isFinite(body.seconds) ? body.seconds : 0;
    if (kind === "watch" && (seconds <= 0 || seconds > 60)) throw new HttpError(400, "Report watch time in chunks of up to 60 seconds.");

    const db = adminDb();
    const postRef = db.collection("creatorFeed").doc(body.postId);
    const markRef = postRef.collection("engagement").doc(caller.uid);
    let audienceOf = "";
    const counted = await db.runTransaction(async (tx) => {
      audienceOf = "";
      const [postSnap, markSnap] = await Promise.all([tx.get(postRef), tx.get(markRef)]);
      if (!postSnap.exists) return false;
      const post = postSnap.data() ?? {};
      if (post.uid === caller.uid) return false;
      const mark = markSnap.data() ?? {};
      const now = new Date().toISOString();
      const inc: Record<string, FieldValue> = {};
      const next: Record<string, unknown> = { updatedAt: now };
      if (!markSnap.exists) next.firstAt = now;
      const firstView = () => {
        if (mark.viewed) return;
        next.viewed = true;
        inc.uniqueViewers = FieldValue.increment(1);
        inc.viewCount = FieldValue.increment(1);
        inc.views = FieldValue.increment(1);
      };
      firstView();
      if (kind === "complete" && !mark.completed) {
        next.completed = true;
        inc.completedViews = FieldValue.increment(1);
        if (typeof post.uid === "string") audienceOf = post.uid;
      }
      if (kind === "share" && !mark.shared) { next.shared = true; inc.shareCount = FieldValue.increment(1); }
      if (kind === "profileVisit" && !mark.profileVisited) { next.profileVisited = true; inc.profileVisitsFromPost = FieldValue.increment(1); }
      if (kind === "replay" && (mark.replays ?? 0) < MAX_REPLAYS_PER_VIEWER) {
        next.replays = (mark.replays ?? 0) + 1;
        inc.replayCount = FieldValue.increment(1);
      }
      if (kind === "watch") {
        const duration = typeof post.videoDuration === "number" && post.videoDuration > 0 ? post.videoDuration : 60;
        const cap = Math.min(1800, Math.max(60, duration * 3));
        const allowed = Math.max(0, Math.min(seconds, cap - (mark.watchSeconds ?? 0)));
        if (allowed > 0) {
          next.watchSeconds = (mark.watchSeconds ?? 0) + allowed;
          inc.watchTime = FieldValue.increment(Math.round(allowed * 10) / 10);
        }
      }
      tx.set(markRef, next, { merge: true });
      if (Object.keys(inc).length > 0) tx.update(postRef, inc);
      return Object.keys(inc).length > 0;
    });
    // Finishing a video counts the viewer once toward the creator's monetisation audience.
    if (audienceOf) await countAudience(db, audienceOf, caller.uid, "video");
    return NextResponse.json({ success: true, counted });
  });
}

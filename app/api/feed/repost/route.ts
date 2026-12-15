import { assertNotOnHold, guardRate } from "@/lib/server/antiCheat";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { pushNotice } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";

/**
 * POST { postId, repost: boolean } → repost (or undo) a feed post, TikTok-style. Each person counts
 * once: creatorFeed/{postId}/reposts/{uid} marks it, users/{uid}/reposts/{postId} lists it on their
 * profile, and the post's repostCount moves in the same transaction. You can't repost your own post
 * or a draft, and suspended accounts can't repost.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    assertNotOnHold(caller.profile);
    await guardRate(caller.uid, "repost", "feed/repost");
    const body = (await request.json().catch(() => ({}))) as { postId?: unknown; repost?: unknown };
    if (typeof body.postId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(body.postId)) throw new HttpError(400, "Unknown post.");
    if (typeof body.repost !== "boolean") throw new HttpError(400, "Say whether to repost or undo.");
    if (typeof caller.profile.suspendedUntil === "string" && new Date(caller.profile.suspendedUntil).getTime() > Date.now()) {
      throw new HttpError(403, "Your account is suspended.");
    }
    const db = adminDb();
    const postRef = db.collection("creatorFeed").doc(body.postId);
    const markRef = postRef.collection("reposts").doc(caller.uid);
    const listRef = db.collection("users").doc(caller.uid).collection("reposts").doc(body.postId);
    const result = await db.runTransaction(async (tx) => {
      const [postSnap, markSnap] = await Promise.all([tx.get(postRef), tx.get(markRef)]);
      if (!postSnap.exists) throw new HttpError(404, "This post isn't available.");
      const post = postSnap.data() ?? {};
      if (post.isDraft === true) throw new HttpError(404, "This post isn't available.");
      if (post.uid === caller.uid) throw new HttpError(400, "You can't repost your own post.");
      const already = markSnap.exists;
      if (body.repost === already) return { changed: false, authorUid: post.uid as string };
      const now = new Date().toISOString();
      if (body.repost) {
        const who = {
          uid: caller.uid,
          displayName: typeof caller.profile.displayName === "string" ? caller.profile.displayName.slice(0, 80) : "Someone",
          handle: typeof caller.profile.handle === "string" ? caller.profile.handle : null,
          createdAt: now,
        };
        tx.create(markRef, who);
        tx.set(listRef, { ...who, postId: body.postId, postUid: post.uid });
        tx.update(postRef, { repostCount: FieldValue.increment(1) });
      } else {
        tx.delete(markRef);
        tx.delete(listRef);
        if ((post.repostCount ?? 0) > 0) tx.update(postRef, { repostCount: FieldValue.increment(-1) });
      }
      return { changed: true, authorUid: post.uid as string };
    });
    if (result.changed && body.repost && result.authorUid) {
      const name = typeof caller.profile.displayName === "string" ? caller.profile.displayName : "Someone";
      const notice = {
        type: "POST_REPOST",
        title: "New repost",
        body: `${name} reposted your post.`,
        actionURL: `/feed/${body.postId}`,
        ...(typeof caller.profile.photoURL === "string" && caller.profile.photoURL ? { imageURL: caller.profile.photoURL } : {}),
        isRead: false,
        createdAt: new Date().toISOString(),
      };
      const ref = await db.collection("users").doc(result.authorUid).collection("notifications").add(notice).catch(() => null);
      if (ref) await pushNotice(result.authorUid, ref.id, notice);
    }
    return NextResponse.json({ success: true, reposted: body.repost, changed: result.changed });
  });
}

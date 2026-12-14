import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { idIsSafe } from "@/lib/animationCatalog";
import { isMaturity, legacyAnimationRating } from "@/lib/contentRatings";
export const dynamic = "force-dynamic";
function assertModerator(profile: Record<string, unknown>) {
  if (profile.isAdmin !== true || !["sub", "super", undefined].includes(profile.adminType as string | undefined))
    throw new HttpError(403, "Admin review required.");
}
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    assertModerator(caller.profile);
    const db = adminDb();
    const [seriesSnap, episodeSnap] = await Promise.all([
      db.collection("animationSeries").where("status", "==", "pending").get(),
      db.collection("animationEpisodeReviewQueue").where("status", "==", "pending").get(),
    ]);
    // Episodes may belong to an already-approved series, so the pending
    // series list alone cannot supply a searchable parent title.
    const episodeParents = Array.from(new Set(episodeSnap.docs.map(d => d.data().seriesId as string)))
      .filter(idIsSafe);
    const parentSnaps = await Promise.all(episodeParents.map(id => db.collection("animationSeries").doc(id).get()));
    const parentTitles = new Map(parentSnaps.map(d => [d.id, String(d.data()?.title || "")]));
    return Response.json({
      series: seriesSnap.docs.map(doc => ({ ...doc.data(), id: doc.id })),
      episodes: episodeSnap.docs.map(doc => {
        const { videoUrl, ...rest } = doc.data();
        // Moderators can open controlled preview URL from a specifically authorized route;
        // keep the URL out of generic public indexes until approval.
        return { ...rest, id: doc.data().episodeId, videoUrl, seriesTitle: parentTitles.get(String(doc.data().seriesId)) || "" };
      }),
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    assertModerator(caller.profile);
    const payload = await request.json().catch(() => ({})) as Record<string, unknown>;
    const kind = payload.kind;
    const action = payload.action;
    const seriesId = payload.seriesId;
    const episodeId = payload.episodeId;
    if (!["series", "episode"].includes(String(kind)) ||
        !["approve", "reject", "remove"].includes(String(action)) ||
        !idIsSafe(seriesId) || (kind === "episode" && !idIsSafe(episodeId)))
      throw new HttpError(400, "Invalid moderation request.");
    const db = adminDb();
    const ref = kind === "series" ? db.collection("animationSeries").doc(seriesId as string)
      : db.collection("animationSeries").doc(seriesId as string).collection("episodes").doc(episodeId as string);
    const audit = db.collection("animationModerationAudit").doc();
    const queueRef = kind === "episode"
      ? db.collection("animationEpisodeReviewQueue").doc(String(seriesId) + "_" + String(episodeId)) : null;
    const result = await db.runTransaction(async tx => {
      const [target, parent] = await Promise.all([
        tx.get(ref),
        kind === "episode" ? tx.get(db.collection("animationSeries").doc(seriesId as string)) : Promise.resolve(null),
      ]);
      if (!target.exists) throw new HttpError(404, "Submission not found.");
      if (kind === "episode" && action === "approve" && parent?.data()?.status !== "approved")
        throw new HttpError(409, "Approve the animation series before publishing an episode.");
      const previousStatus = target.data()?.status;
      if (previousStatus !== "pending" && action !== "remove")
        throw new HttpError(409, "Only pending submissions can be approved or rejected.");
      if (previousStatus === "removed" && action === "remove")
        throw new HttpError(409, "Already removed.");
      const status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "removed";
      const now = new Date().toISOString();
      // The moderator confirms (or corrects) the series' age rating when approving it.
      const rating = kind === "series" && action === "approve" && isMaturity(payload.maturity) ? payload.maturity : null;
      tx.update(ref, {
        status, reviewNote: String(payload.reason || "").slice(0, 600),
        reviewedAt: now, reviewedBy: caller.uid,
        ...(rating ? { maturity: rating, contentRating: legacyAnimationRating(rating), maturityLockedAt: now } : {}),
      });
      tx.create(audit, { seriesId, episodeId: kind === "episode" ? episodeId : "",
        kind, action, previousStatus, status, moderatorUid: caller.uid,
        reason: String(payload.reason || "").slice(0, 600), createdAt: now });
      if (kind === "episode" && parent) {
        // The browse page reads counts off the series; clear it so the next list recounts.
        tx.update(parent.ref, {
          episodeCount: FieldValue.delete(),
          ...(status === "approved" ? { latestEpisodeAt: now, updatedAt: now } : {}),
        });
      }
      if (queueRef) tx.set(queueRef, {
        status, reviewedAt: now, reviewedBy: caller.uid,
      }, { merge: true });
      return status;
    });
    return Response.json({ success: true, status: result }, { headers: { "Cache-Control": "no-store" } });
  });
}

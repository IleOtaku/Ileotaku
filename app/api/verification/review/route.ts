import {
  adminDb,
  authenticate,
  handle,
  HttpError,
} from "@/lib/server/firebaseAdmin";
import { syncVerificationSnapshots } from "@/lib/server/verificationSnapshots";
import { NoticeOutbox } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (
      caller.profile.isAdmin !== true ||
      caller.profile.isBanned === true ||
      Date.parse(String(caller.profile.suspendedUntil ?? "")) > Date.now()
    )
      throw new HttpError(403, "An active administrator account is required.");
    const { targetUid, action, verifiedType, reason } =
      (await request.json().catch(() => ({}))) ?? {};
    if (
      typeof targetUid !== "string" ||
      !/^[\w-]{1,128}$/.test(targetUid) ||
      !["approve", "reject"].includes(action)
    )
      throw new HttpError(400, "Invalid review.");
    if (
      action === "approve" &&
      !["creator", "publisher"].includes(verifiedType)
    )
      throw new HttpError(400, "Choose a verification type.");
    if (
      action === "reject" &&
      (typeof reason !== "string" ||
        reason.trim().length < 5 ||
        reason.length > 500)
    )
      throw new HttpError(400, "Give a rejection reason of 5–500 characters.");
    const db = adminDb();
    const notices = new NoticeOutbox();
    await db.runTransaction(async (tx) => {
      notices.reset();
      const profileRef = db.collection("users").doc(targetUid);
      const appRef = db.collection("verificationApplications").doc(targetUid);
      const [profile, application] = await Promise.all([
        tx.get(profileRef),
        tx.get(appRef),
      ]);
      if (!profile.exists || !application.exists)
        throw new HttpError(404, "Application or account not found.");
      if (application.data()!.status !== "pending")
        throw new HttpError(
          409,
          "This application has already been reviewed. Refresh the list.",
        );
      const current = profile.data()!;
      if (action === "approve") {
        if (
          current.creatorAccessRevoked ||
          current.isBanned ||
          Date.parse(String(current.suspendedUntil ?? "")) > Date.now() ||
          (verifiedType === "publisher"
            ? !current.isPublisher
            : !current.isCreator)
        )
          throw new HttpError(
            409,
            "This account is no longer eligible for that badge.",
          );
        tx.update(profileRef, {
          isVerified: true,
          verifiedType,
          verificationExpiresAt: null,
        });
      }
      const now = new Date().toISOString();
      tx.update(appRef, {
        status: action === "approve" ? "approved" : "rejected",
        reviewedAt: now,
        reviewedBy: caller.uid,
        ...(action === "reject" ? { rejectionReason: reason.trim() } : {}),
      });
      notices.write(tx, profileRef, {
        type: action === "approve" ? "BADGE_APPROVED" : "MODERATION_ACTION",
        title:
          action === "approve"
            ? "You're verified!"
            : "Verification application reviewed",
        body:
          action === "approve"
            ? `Your free, permanent ${verifiedType} badge is active.`
            : `${reason.trim()} You can reapply in 7 days.`,
        actionURL: "/profile?tab=settings#verification",
        isRead: false,
        createdAt: now,
      });
    });
    await notices.flush();
    if (action === "approve") {
      try {
        await syncVerificationSnapshots(targetUid);
      } catch (error) {
        console.error("[verification] Badge snapshot refresh failed", error);
      }
    }
    return Response.json({ success: true });
  });
}

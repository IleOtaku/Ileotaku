import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { verificationContext } from "@/lib/server/verificationWorkflow";
import { syncVerificationSnapshots } from "@/lib/server/syncVerificationSnapshots";
import { NoticeOutbox } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Administrator access required.");
    const { targetUid, action, verifiedType, reason } = await request.json().catch(() => ({}));
    if (typeof targetUid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(targetUid)) throw new HttpError(400, "Invalid account identifier.");
    if (!["approve", "reject", "grant", "unverify", "sync"].includes(action)) throw new HttpError(400, "Invalid verification action.");
    if (["approve", "grant"].includes(action) && !["creator", "publisher"].includes(verifiedType)) throw new HttpError(400, "Choose Creator or Publisher.");
    if (action === "reject" && (typeof reason !== "string" || reason.trim().length < 10 || reason.length > 1000)) throw new HttpError(400, "Explain the rejection in 10–1,000 characters.");
    const db = adminDb();
    const notices = new NoticeOutbox();
    if (action !== "sync") await db.runTransaction(async tx => {
      notices.reset();
      const actor = (await tx.get(db.collection("users").doc(caller.uid))).data();
      if (actor?.isAdmin !== true || actor.isBanned === true || Date.parse(String(actor.suspendedUntil ?? "")) > Date.now()) throw new HttpError(403, "Administrator access required.");
      const context = await verificationContext(targetUid, tx);
      const { profileRef, applicationRef, application, eligibility, evidence } = context;
      const now = new Date().toISOString();
      if (["approve", "reject"].includes(action) && application?.status !== "pending") throw new HttpError(409, "This application has already been reviewed. Refresh the list.");
      if (["approve", "grant"].includes(action)) {
        if (!eligibility.checks.every(c => c.met)) throw new HttpError(409, "This account no longer meets the verification checklist.");
        if (verifiedType === "publisher" && evidence.profile.isPublisher !== true) throw new HttpError(409, "Activate a publisher account before granting a publisher badge.");
        tx.update(profileRef, { isVerified: true, verifiedType, verificationExpiresAt: null, updatedAt: now });
        if (application) tx.update(applicationRef, { status: "approved", reviewedAt: now, reviewedBy: caller.uid });
      } else if (action === "reject") {
        tx.update(applicationRef, { status: "rejected", rejectionReason: reason.trim(), reviewedAt: now, reviewedBy: caller.uid });
      } else {
        tx.update(profileRef, { isVerified: false, verifiedType: null, verified: false, updatedAt: now });
        if (application?.status === "approved") tx.update(applicationRef, { status: "rejected", rejectionReason: "Verification removed by a moderator.", reviewedAt: now, reviewedBy: caller.uid });
      }
      tx.create(db.collection("verificationAudit").doc(), { actorUid: caller.uid, targetUid, action, verifiedType: verifiedType ?? null, reason: reason ?? null, createdAt: now });
      notices.write(tx, profileRef, {
        type: action === "approve" || action === "grant" ? "badge_approved" : "moderation_action",
        title: action === "approve" || action === "grant" ? "You're verified!" : "Verification reviewed",
        body: action === "reject" ? `${reason.trim()} You can reapply in 7 days.` : action === "unverify" ? "Your verification was removed. Check Settings for your current status." : "Your free, permanent badge is now active.",
        actionURL: "/profile?tab=settings", isRead: false, createdAt: now,
      });
    });
    await notices.flush();
    const snapshotsSynced = action === "reject" ? true : await syncVerificationSnapshots(targetUid);
    return Response.json({ success: true, snapshotsSynced });
  });
}

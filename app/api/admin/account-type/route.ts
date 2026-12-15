import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { readerAccountPatch } from "@/lib/creatorAccountPolicy";
import { syncVerificationSnapshots } from "@/lib/server/syncVerificationSnapshots";
import { NoticeOutbox } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Administrator access required.");
    const body = await request.json().catch(() => ({}));
    const { targetUid, accountType } = body;
    if (typeof targetUid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(targetUid)) throw new HttpError(400, "Invalid account identifier.");
    if (!["reader", "creator", "publisher"].includes(accountType)) throw new HttpError(400, "Choose a valid account type.");
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (accountType === "reader" && (reason.length < 10 || reason.length > 500)) throw new HttpError(400, "Give a reason of 10–500 characters.");
    const db = adminDb();
    const target = db.collection("users").doc(targetUid);
    const audit = db.collection("accountTypeAudit").doc();
    const notices = new NoticeOutbox();
    const patch = await db.runTransaction(async tx => {
      notices.reset();
      const [actor, current, application, restriction] = await Promise.all([
        tx.get(db.collection("users").doc(caller.uid)), tx.get(target),
        tx.get(db.collection("verificationApplications").doc(targetUid)),
        tx.get(db.collection("creatorAccess").doc(targetUid)),
      ]);
      const admin = actor.data();
      if (admin?.isAdmin !== true || admin.isBanned === true || Date.parse(String(admin.suspendedUntil ?? "")) > Date.now()) throw new HttpError(403, "Administrator access required.");
      if (!current.exists) throw new HttpError(404, "Account not found.");
      const p = current.data()!;
      if (p.isAdmin === true || p.isFounder === true) throw new HttpError(403, "Staff and founder accounts are protected. Manage their staff role separately.");
      const superAdmin = admin.adminType === undefined || admin.adminType === "super";
      if ((accountType === "reader" || p.creatorAccessRevoked === true || restriction.data()?.revoked === true) && !superAdmin)
        throw new HttpError(403, "Only a Super Admin can remove or restore creator access.");
      if (accountType === "reader" && !p.isCreator && !p.isPublisher && p.role !== "creator") throw new HttpError(409, "This is already a normal account.");
      const now = new Date().toISOString();
      const next = accountType === "reader" ? { ...readerAccountPatch(p), foundingCreator: false, creatorAccessReason: reason, creatorAccessChangedAt: now, updatedAt: now } : {
        role: "creator", isCreator: true, isPublisher: accountType === "publisher",
        creatorAccessRevoked: false, creatorAccessReason: null, creatorAccessChangedAt: now, updatedAt: now,
        // Changing professional account type must not leave the previous type's badge attached.
        ...(p.verifiedType && p.verifiedType !== accountType ? { isVerified: false, verifiedType: null, verificationExpiresAt: null } : {}),
      };
      tx.update(target, next);
      tx.set(db.collection("creatorAccess").doc(targetUid), { revoked: accountType === "reader", changedBy: caller.uid, changedAt: now });
      if (accountType === "reader" && application.exists) tx.update(application.ref, {
        status: "rejected", rejectionReason: `Creator access removed: ${reason}`, reviewedBy: caller.uid, reviewedAt: now,
      });
      tx.create(audit, { actorUid: caller.uid, targetUid, accountType, reason,
        previous: { isCreator: p.isCreator === true, isPublisher: p.isPublisher === true, role: p.role ?? "reader" }, createdAt: now });
      notices.write(tx, target, {
        type: "moderation_action", title: accountType === "reader" ? "Account changed to reader" : "Creator access updated",
        body: accountType === "reader" ? `${reason} Your content and purchases are preserved. Contact support to appeal.` : `Your ${accountType} account is active.`,
        actionURL: accountType === "reader" ? "/contact" : "/creator", isRead: false, createdAt: now,
      });
      return next;
    });
    await notices.flush();
    const snapshotsSynced = await syncVerificationSnapshots(targetUid);
    return Response.json({ success: true, patch, snapshotsSynced });
  });
}

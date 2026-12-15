import {
  adminDb,
  authenticate,
  handle,
  HttpError,
} from "@/lib/server/firebaseAdmin";
import { readerAccountPatch } from "@/lib/creatorAccountPolicy";
import { syncVerificationSnapshots } from "@/lib/server/verificationSnapshots";
import { NoticeOutbox } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "super");
    if (
      caller.profile.isBanned === true ||
      Date.parse(String(caller.profile.suspendedUntil ?? "")) > Date.now()
    )
      throw new HttpError(403, "Your account cannot manage creator access.");
    const body = await request.json().catch(() => ({}));
    const { targetUid, action, reason } = body ?? {};
    if (
      typeof targetUid !== "string" ||
      !/^[\w-]{1,128}$/.test(targetUid) ||
      !["restore", "revert"].includes(action)
    )
      throw new HttpError(400, "Choose a valid account and action.");
    if (
      typeof reason !== "string" ||
      reason.trim().length < 10 ||
      reason.length > 500
    )
      throw new HttpError(400, "Add a reason between 10 and 500 characters.");
    const db = adminDb();
    const targetRef = db.collection("users").doc(targetUid);
    const appRef = db.collection("verificationApplications").doc(targetUid);
    const auditRef = db.collection("creatorAccountAudit").doc();
    const notices = new NoticeOutbox();
    const patch = await db.runTransaction(async (tx) => {
      notices.reset();
      const [target, application] = await Promise.all([
        tx.get(targetRef),
        tx.get(appRef),
      ]);
      if (!target.exists) throw new HttpError(404, "Account not found.");
      const profile = target.data()!;
      if (profile.isAdmin || profile.isFounder || targetUid === caller.uid)
        throw new HttpError(
          403,
          "Administrator and founder accounts are protected.",
        );
      const now = new Date().toISOString();
      const change =
        action === "revert"
          ? { ...readerAccountPatch(profile), foundingCreator: false, creatorAccessReason: reason.trim() }
          : { isCreator: true, role: "creator", creatorAccessRevoked: false, creatorAccessReason: null };
      tx.update(targetRef, {
        ...change,
        creatorAccessChangedAt: now,
        updatedAt: now,
      });
      // Survives deletion/recreation of a profile using the same Auth UID.
      tx.set(db.collection("creatorAccess").doc(targetUid), {
        revoked: action === "revert",
        changedBy: caller.uid,
        changedAt: now,
      });
      if (action === "revert" && application.exists)
        tx.update(appRef, {
          status: "rejected",
          reviewedAt: now,
          reviewedBy: caller.uid,
          rejectionReason: `Creator access removed: ${reason.trim()}`,
        });
      tx.set(auditRef, {
        actorUid: caller.uid,
        targetUid,
        action,
        reason: reason.trim(),
        timestamp: now,
        previous: {
          isCreator: profile.isCreator === true,
          isPublisher: profile.isPublisher === true,
          verifiedType: profile.verifiedType ?? null,
        },
      });
      notices.write(tx, targetRef, {
        uid: targetUid,
        type: "MODERATION_ACTION",
        title:
          action === "revert"
            ? "Account switched to reader"
            : "Creator access restored",
        body:
          action === "revert"
            ? `Your creator access and creator/publisher badge were removed. ${reason.trim()} Contact support to request restoration.`
            : `You can use the Creator Studio again. ${reason.trim()}`,
        actionURL: "/creator",
        isRead: false,
        createdAt: now,
      });
      return change;
    });
    await notices.flush();
    let warning: string | undefined;
    try {
      await syncVerificationSnapshots(targetUid);
    } catch (error) {
      console.error("[creator-account] Badge snapshot refresh failed", error);
      warning =
        "Account updated. Some older badge displays need a refresh; retry this action to resync them.";
    }
    await auditRef.update({ badgeSyncPending: !!warning });
    return Response.json(
      { success: true, patch, ...(warning ? { warning } : {}) },
      { headers: { "Cache-Control": "no-store" } },
    );
  });
}

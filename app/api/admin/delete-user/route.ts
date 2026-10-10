import { getAuth } from "firebase-admin/auth";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

/** The request body's IDs confer no privileges. Only the verified token and
 * current server-side Super Admin record authorize permanent account deletion.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "super");
    const body = (await request.json().catch(() => ({}))) as { targetUid?: unknown };
    const targetUid = body.targetUid;
    if (typeof targetUid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(targetUid))
      throw new HttpError(400, "Invalid account identifier.");
    if (targetUid === caller.uid)
      throw new HttpError(403, "You cannot delete your own administrator account.");

    const db = adminDb();
    const targetRef = db.collection("users").doc(targetUid);
    const snap = await targetRef.get();
    // Protect the founder and other Super Admins from accidental deletion,
    // including when their adminType predates the current role model.
    if (snap.exists) {
      const target = snap.data()!;
      const isProtected = target.isFounder === true ||
        (target.isAdmin === true && (target.adminType === undefined || target.adminType === "super"));
      if (isProtected) throw new HttpError(403, "A founder or Super Admin account cannot be deleted here.");
    }

    // Record the authorized request before the irreversible Auth deletion.
    const audit = db.collection("deletedAccounts").doc();
    await audit.create({
      targetUid, deletedBy: caller.uid, requestedAt: new Date().toISOString(),
      status: "started", reason: "admin_deletion",
    });

    try {
      await getAuth().deleteUser(targetUid).catch((err: { code?: string }) => {
        if (err.code !== "auth/user-not-found") throw err;
      });
      // recursiveDelete safely removes nested user data, including all new
      // purchase, receipt, visitor-reveal, and notification subcollections.
      await db.recursiveDelete(targetRef);
      const posts = await db.collection("creatorFeed").where("uid", "==", targetUid).get();
      for (const post of posts.docs) await db.recursiveDelete(post.ref);
      await audit.update({ status: "completed", deletedAt: new Date().toISOString() });
    } catch (error) {
      // Keep the audit trail so interrupted deletions can be reconciled.
      await audit.update({ status: "failed", failedAt: new Date().toISOString() }).catch(() => {});
      throw error;
    }
    return Response.json({ success: true });
  });
}

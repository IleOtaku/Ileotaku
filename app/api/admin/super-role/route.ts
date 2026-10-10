import { canManageSuperAppointments, isPrimaryAdministrator, isAppointableSubAdmin, isAppointedSuperAdmin } from "@/lib/superAdminAppointments";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";


/**
 * Only the original/legacy super administrator (or founder) can appoint up to
 * two additional super administrators. Counts are checked in a Firestore
 * transaction, not by the browser, to prevent concurrent over-promotion.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "super");
    if (!canManageSuperAppointments(caller.profile))
      throw new HttpError(403, "Only the primary super administrator can manage super-admin appointments.");

    const body = (await request.json().catch(() => ({}))) as { targetUid?: unknown; action?: unknown };
    const { targetUid, action } = body;
    if (typeof targetUid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(targetUid))
      throw new HttpError(400, "Invalid account identifier.");
    if (action !== "promote" && action !== "demote")
      throw new HttpError(400, "Invalid role action.");
    if (targetUid === caller.uid)
      throw new HttpError(403, "You cannot change your own super-admin role.");

    const db = adminDb();
    const targetRef = db.collection("users").doc(targetUid);
    const auditRef = db.collection("adminRoleAudit").doc();
    await db.runTransaction(async (tx) => {
      const adminQuery = db.collection("users").where("isAdmin", "==", true);
      const [admins, target] = await Promise.all([tx.get(adminQuery), tx.get(targetRef)]);
      if (!target.exists) throw new HttpError(404, "Account not found.");
      const current = target.data()!;
      // Only the legacy/primary admin role is immutable. A Founder badge
      // is an independent verification distinction, not an admin role.
      if (isPrimaryAdministrator(current))
        throw new HttpError(403, "The primary administrator's role cannot be changed.");

      if (action === "promote") {
        if (!isAppointableSubAdmin(current))
          throw new HttpError(400, "Only existing sub-admins can be promoted.");
        // Count ALL appointed super-admin roles, including users with a Founder badge.
        // Otherwise promoting a Founder could silently bypass the two-seat cap.
        const appointed = admins.docs.filter((doc) => isAppointedSuperAdmin(doc.data())).length;
        if (appointed >= 2) throw new HttpError(409, "Maximum of two additional super-admins reached.");
        tx.update(targetRef, { adminType: "super", updatedAt: new Date().toISOString() });
      } else {
        if (!isAppointedSuperAdmin(current))
          throw new HttpError(400, "This account is not an appointed super-admin.");
        tx.update(targetRef, { adminType: "sub", updatedAt: new Date().toISOString() });
      }
      // Role change and its audit record must succeed or fail together.
      tx.set(auditRef, {
        actorUid: caller.uid, targetUid, action, timestamp: new Date().toISOString(),
      });
    });
    return Response.json({ success: true, adminType: action === "promote" ? "super" : "sub" });
  });
}

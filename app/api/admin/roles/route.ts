import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

const MANAGED_ROLES = ["sub", "accountant", "technical", "community"] as const;
type ManagedRole = (typeof MANAGED_ROLES)[number];

/**
 * Admin role writes must go through the Admin SDK. Client Firestore rules deliberately
 * prohibit changing isAdmin/adminType, so the browser must never write these fields itself.
 * Super Admin authority is revalidated from the signed-in user's live profile on every call.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "super");
    const body = (await request.json().catch(() => ({}))) as {
      targetUid?: unknown;
      action?: unknown;
      adminType?: unknown;
    };

    const { targetUid, action, adminType } = body;
    if (typeof targetUid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(targetUid))
      throw new HttpError(400, "Invalid account identifier.");
    if (targetUid === caller.uid)
      throw new HttpError(403, "You cannot change your own administrator role.");

    if (action !== "grant" && action !== "remove")
      throw new HttpError(400, "Invalid admin role action.");
    if (action === "grant" && !MANAGED_ROLES.includes(adminType as ManagedRole))
      throw new HttpError(400, "Choose a valid non-super admin role.");

    const db = adminDb();
    const targetRef = db.collection("users").doc(targetUid);
    const auditRef = db.collection("adminRoleAudit").doc();

    await db.runTransaction(async (tx) => {
      const targetSnap = await tx.get(targetRef);
      if (!targetSnap.exists) throw new HttpError(404, "Account not found.");

      const target = targetSnap.data()!;
      const isPrimary = target.isAdmin === true &&
        (target.adminType === undefined || target.adminType === null);
      const isSuper = target.isAdmin === true && target.adminType === "super";

      // Primary and appointed Super Admins have a separate, explicit appointment flow.
      // This endpoint only manages the four delegated admin roles.
      if (isPrimary || isSuper)
        throw new HttpError(403, "Super-admin accounts must be managed through Super-admin appointments.");
      if (action === "remove" && target.isAdmin !== true)
        throw new HttpError(409, "This account does not currently have admin access.");

      const now = new Date().toISOString();
      const previousAdminType = target.isAdmin === true ? target.adminType ?? "super" : null;
      if (action === "grant") {
        tx.update(targetRef, { isAdmin: true, adminType: adminType as ManagedRole, updatedAt: now });
      } else {
        tx.update(targetRef, { isAdmin: false, adminType: null, updatedAt: now });
      }
      tx.create(auditRef, {
        actorUid: caller.uid,
        targetUid,
        action,
        previousAdminType,
        nextAdminType: action === "grant" ? adminType : null,
        createdAt: now,
      });
    });

    return Response.json({
      success: true,
      targetUid,
      isAdmin: action === "grant",
      adminType: action === "grant" ? adminType : null,
    });
  });
}

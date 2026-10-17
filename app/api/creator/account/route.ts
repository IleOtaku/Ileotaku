import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const ref = adminDb().collection("users").doc(caller.uid);
    await adminDb().runTransaction(async tx => {
      const [profile, restriction] = await Promise.all([tx.get(ref), tx.get(adminDb().collection("creatorAccess").doc(caller.uid))]);
      if (!profile.exists) throw new HttpError(404, "Account not found.");
      const p = profile.data()!;
      if (p.creatorAccessRevoked === true || restriction.data()?.revoked === true) throw new HttpError(403, "Creator access was removed by a Super Admin. Contact support to appeal.");
      if (p.isBanned === true || Date.parse(p.suspendedUntil ?? "") > Date.now()) throw new HttpError(403, "Creator activation is unavailable during an active ban or suspension.");
      tx.update(ref, { isCreator: true, role: p.isAdmin ? "admin" : "creator", updatedAt: new Date().toISOString() });
    });
    return Response.json({ success: true });
  });
}

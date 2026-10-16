import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const ref = adminDb().collection("users").doc(caller.uid);
    await adminDb().runTransaction(async tx => {
      const p = (await tx.get(ref)).data()!;
      if (p.creatorAccessRevoked === true) throw new HttpError(403, "Creator access was removed by a Super Admin. Contact support to appeal.");
      if (p.isBanned === true || Date.parse(p.suspendedUntil ?? "") > Date.now()) throw new HttpError(403, "Creator activation is unavailable during an active ban or suspension.");
      tx.update(ref, { isCreator: true, role: p.isAdmin ? "admin" : "creator", updatedAt: new Date().toISOString() });
    });
    return Response.json({ success: true });
  });
}

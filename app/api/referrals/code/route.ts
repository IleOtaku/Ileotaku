import { randomBytes } from "node:crypto";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

/** Atomically allocate a stable, unique referral code. Existing legacy handle-based
 * codes keep working; newly issued codes cannot be reserved from a browser.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const db = adminDb();
    const userRef = db.collection("users").doc(caller.uid);
    const current = caller.profile.referralCode;
    if (typeof current === "string" && /^[A-Za-z0-9_-]{3,40}$/.test(current)) {
      return Response.json({ code: current.toUpperCase() });
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = "IO" + randomBytes(6).toString("hex").toUpperCase();
      const codeRef = db.collection("referralCodes").doc(code);
      const result = await db.runTransaction(async tx => {
        const [user, reservation] = await Promise.all([tx.get(userRef), tx.get(codeRef)]);
        if (!user.exists) throw new HttpError(404, "Account not found.");
        const saved = user.data()?.referralCode;
        if (typeof saved === "string" && /^[A-Za-z0-9_-]{3,40}$/.test(saved))
          return { code: saved.toUpperCase(), collision: false };
        if (reservation.exists) return { code: "", collision: true };
        tx.create(codeRef, { uid: caller.uid, createdAt: new Date().toISOString() });
        tx.update(userRef, { referralCode: code });
        return { code, collision: false };
      });
      if (!result.collision) return Response.json({ code: result.code });
    }
    throw new HttpError(503, "Couldn't allocate a referral code. Try again.");
  });
}

import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { birthDateProblem, formatBirthDate, parseBirthDate } from "@/lib/agePolicy";
import { profileAgeFields } from "@/lib/server/ageRecords";

export const dynamic = "force-dynamic";

/**
 * Records the signed-in person's date of birth, once. After that it is locked: changing it takes
 * an admin (POST /api/admin/age), so nobody can make themselves older to get past the age gate.
 * The date itself goes to ageRecords/{uid}, which browsers can't read; the profile only gets the
 * fields the rest of the app needs (lib/agePolicy.ts).
 */
export async function POST(request: Request) {
  return handle(async () => {
    const { uid } = await authenticate(request);
    const body = (await request.json().catch(() => ({}))) as { birthDate?: unknown };
    const now = new Date();
    const birth = parseBirthDate(body.birthDate);
    const problem = birthDateProblem(birth, now);
    if (problem === "future") throw new HttpError(400, "That date is in the future.");
    if (problem === "too_old") throw new HttpError(400, "Please check the year.");
    if (!birth || problem) throw new HttpError(400, "Enter your full date of birth.");

    const db = adminDb();
    const recordRef = db.collection("ageRecords").doc(uid);
    const userRef = db.collection("users").doc(uid);
    const at = now.toISOString();
    const fields = profileAgeFields(birth, now, at);
    await db.runTransaction(async (tx) => {
      const existing = await tx.get(recordRef);
      if (existing.exists) throw new HttpError(409, "Your date of birth is already set. Contact support if it's wrong.");
      tx.set(recordRef, {
        uid, birthDate: formatBirthDate(birth), setAt: at, setBy: uid, source: "self",
        history: [{ birthDate: formatBirthDate(birth), at, by: uid, reason: "Given by the account holder" }],
      });
      tx.set(userRef, fields, { merge: true });
    });
    return Response.json({ success: true, ageBlocked: fields.ageBlocked });
  });
}

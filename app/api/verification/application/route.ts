import {
  adminDb,
  authenticate,
  handle,
  HttpError,
} from "@/lib/server/firebaseAdmin";
import { getVerificationEvidence } from "@/lib/server/verificationEvidence";
import {
  evaluateVerificationEligibility,
  validateVerificationSubmission,
} from "@/lib/verificationPolicy";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const [evidence, application] = await Promise.all([
      getVerificationEvidence(caller.uid),
      adminDb().collection("verificationApplications").doc(caller.uid).get(),
    ]);
    return Response.json(
      evaluateVerificationEligibility(
        caller.profile,
        evidence,
        application.data() ?? null,
      ),
      { headers },
    );
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = await request.json().catch(() => ({}));
    let input: ReturnType<typeof validateVerificationSubmission>;
    try {
      input = validateVerificationSubmission(body ?? {});
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    const db = adminDb();
    const evidence = await getVerificationEvidence(caller.uid);
    await db.runTransaction(async (tx) => {
      const profileRef = db.collection("users").doc(caller.uid);
      const appRef = db.collection("verificationApplications").doc(caller.uid);
      const [profile, previous] = await Promise.all([
        tx.get(profileRef),
        tx.get(appRef),
      ]);
      if (!profile.exists) throw new HttpError(404, "Account not found.");
      const current = profile.data()!;
      if (
        current.isVerified &&
        (current.verifiedType === "creator" ||
          current.verifiedType === "publisher")
      )
        throw new HttpError(
          409,
          "Your creator verification is already active.",
        );
      const eligibility = evaluateVerificationEligibility(
        current,
        evidence,
        previous.data() ?? null,
      );
      if (!eligibility.eligible)
        throw new HttpError(
          403,
          eligibility.checks
            .filter((check) => !check.met)
            .map((check) => check.detail ?? check.label)
            .join(". "),
        );
      tx.set(appRef, {
        uid: caller.uid,
        displayName: current.displayName ?? "Creator",
        handle: current.handle ?? "",
        photoURL: current.photoURL ?? "",
        isPlatinum: current.isPlatinum === true,
        ...input,
        status: "pending",
        submittedAt: new Date().toISOString(),
        eligibility: evidence,
        policyVersion: 1,
      });
    });
    return Response.json({ success: true }, { headers });
  });
}

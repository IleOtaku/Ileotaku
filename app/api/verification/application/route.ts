import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { verificationContext } from "@/lib/server/verificationWorkflow";
import { parseVerificationSubmission } from "@/lib/verificationRequirements";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const { application, eligibility } = await verificationContext(caller.uid);
    return Response.json({ application, eligibility }, { headers: { "Cache-Control": "no-store" } });
  });
}
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    let submission;
    try { submission = parseVerificationSubmission(await request.json()); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "Invalid application."); }
    await adminDb().runTransaction(async tx => {
      const { applicationRef, eligibility, evidence } = await verificationContext(caller.uid, tx);
      if (!eligibility.canApply) throw new HttpError(409, "Complete the verification checklist before applying. A pending application cannot be replaced.");
      const p = evidence.profile;
      tx.set(applicationRef, {
        uid: caller.uid, displayName: p.displayName, handle: p.handle, photoURL: p.photoURL,
        ...submission, status: "pending", submittedAt: new Date().toISOString(), isPlatinum: p.isPlatinum === true,
        eligibilitySnapshot: { accountAgeDays: eligibility.accountAgeDays, mediaPosts: eligibility.mediaPosts,
          publishedWorks: eligibility.publishedWorks, emailVerified: evidence.emailVerified },
      });
    });
    return Response.json({ success: true });
  });
}

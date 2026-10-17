import type { Transaction } from "firebase-admin/firestore";
import { adminDb, HttpError } from "./firebaseAdmin";
import { getVerificationEvidence } from "./verificationEvidence";
import { evaluateVerificationEligibility } from "@/lib/verificationPolicy";
import type { VerificationApplication } from "@/types";

/** Existing staff routes use the same requirements as the application checklist. */
export async function verificationContext(uid: string, tx?: Transaction) {
  const db = adminDb();
  const profileRef = db.collection("users").doc(uid);
  const applicationRef = db.collection("verificationApplications").doc(uid);
  const restrictionRef = db.collection("creatorAccess").doc(uid);
  const [profile, application, restriction, activity] = await Promise.all([
    tx ? tx.get(profileRef) : profileRef.get(),
    tx ? tx.get(applicationRef) : applicationRef.get(),
    tx ? tx.get(restrictionRef) : restrictionRef.get(),
    getVerificationEvidence(uid),
  ]);
  if (!profile.exists) throw new HttpError(404, "Account not found.");
  const p: Record<string, unknown> = { ...profile.data()!, ...(restriction.data()?.revoked === true ? { creatorAccessRevoked: true } : {}) };
  const app = application.exists ? application.data() as VerificationApplication : null;
  const result = evaluateVerificationEligibility(p, activity, app);
  // A pending application is expected during review; all substantive requirements still apply.
  return { profileRef, applicationRef, application: app, evidence: { profile: p },
    eligibility: { checks: result.checks.filter(check => check.id !== "review") } };
}

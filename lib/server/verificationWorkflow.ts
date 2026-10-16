import { getAuth } from "firebase-admin/auth";
import type { Transaction } from "firebase-admin/firestore";
import { adminDb, HttpError } from "./firebaseAdmin";
import { evaluateVerificationRequirements, type VerificationEvidence } from "@/lib/verificationRequirements";
import type { VerificationApplication } from "@/types";

export async function verificationContext(uid: string, tx?: Transaction) {
  const db = adminDb();
  const profileRef = db.collection("users").doc(uid);
  const applicationRef = db.collection("verificationApplications").doc(uid);
  const postsQuery = db.collection("creatorFeed").where("uid", "==", uid);
  const worksQuery = db.collection("creatorWorks").where("creatorId", "==", uid);
  const [profile, application, posts, works, authUser] = await Promise.all([
    tx ? tx.get(profileRef) : profileRef.get(), tx ? tx.get(applicationRef) : applicationRef.get(),
    tx ? tx.get(postsQuery) : postsQuery.get(), tx ? tx.get(worksQuery) : worksQuery.get(), getAuth().getUser(uid),
  ]);
  if (!profile.exists) throw new HttpError(404, "Account not found.");
  const app = application.exists ? application.data() as VerificationApplication : null;
  const evidence: VerificationEvidence = {
    profile: profile.data()!, application: app, authCreatedAt: authUser.metadata.creationTime,
    emailVerified: authUser.emailVerified,
    mediaPosts: posts.docs.filter(d => {
      const p = d.data();
      return p.isDraft !== true && p.isHidden !== true && p.type !== "poll"
        && (!!p.videoUrl || (Array.isArray(p.attachments) && p.attachments.length > 0));
    }).length,
    publishedWorks: works.docs.filter(d => d.data().status === "published").length,
  };
  return { profileRef, applicationRef, application: app, evidence,
    eligibility: evaluateVerificationRequirements(evidence) };
}

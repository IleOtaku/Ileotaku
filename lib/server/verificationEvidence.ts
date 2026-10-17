import { getAuth } from "firebase-admin/auth";
import { adminDb } from "./firebaseAdmin";
import type { VerificationEvidence } from "../verificationPolicy";

export async function getVerificationEvidence(
  uid: string,
): Promise<VerificationEvidence> {
  const db = adminDb();
  const [account, posts, works] = await Promise.all([
    getAuth().getUser(uid),
    db.collection("creatorFeed").where("uid", "==", uid).get(),
    db.collection("publishedSeries").where("authorId", "==", uid).get(),
  ]);
  const publicPosts = posts.docs
    .map((doc) => doc.data())
    .filter(
      (post) =>
        post.isDeleted !== true &&
        post.isDraft !== true &&
        post.isHidden !== true &&
        post.visibility !== "private" &&
        post.status !== "draft",
    );
  const activeDays = new Set(
    publicPosts
      .map((post) => Date.parse(String(post.createdAt)))
      .filter(Number.isFinite)
      .map((time) => Math.floor(time / 86400000)),
  ).size;
  return {
    createdAt: account.metadata.creationTime,
    emailVerified: account.emailVerified,
    publicPosts: publicPosts.length,
    activeDays,
    publishedWorks: works.docs.filter((doc) => doc.data().isHidden !== true)
      .length,
  };
}

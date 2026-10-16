import { adminDb } from "./firebaseAdmin";

/** Repair every snapshot, including accounts with more than one batch of posts. */
export async function syncVerificationSnapshots(uid: string) {
  const db = adminDb();
  const profile = (await db.collection("users").doc(uid).get()).data();
  if (!profile) return;
  const tier = profile.isFounder
    ? "founder"
    : profile.isAdmin
      ? "admin"
      : profile.isVerified
        ? (profile.verifiedType ?? "verified")
        : null;
  const [posts, works] = await Promise.all([
    db.collection("creatorFeed").where("uid", "==", uid).get(),
    db.collection("publishedSeries").where("authorId", "==", uid).get(),
  ]);
  const rows = [
    ...posts.docs.map((doc) => ({
      ref: doc.ref,
      patch: {
        isVerified: tier !== null,
        verifiedType: tier === "creator" || tier === "publisher" ? tier : null,
        isPublisher: tier === "publisher",
      },
    })),
    ...works.docs.map((doc) => ({
      ref: doc.ref,
      patch: { authorVerified: tier !== null, authorVerifiedType: tier },
    })),
  ];
  for (let i = 0; i < rows.length; i += 400) {
    const batch = db.batch();
    rows.slice(i, i + 400).forEach((row) => batch.update(row.ref, row.patch));
    await batch.commit();
  }
}

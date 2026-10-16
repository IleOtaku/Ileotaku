import { adminDb } from "./firebaseAdmin";

/** Re-read the live profile inside each transaction so concurrent moderation cannot stamp an old badge. */
export async function syncVerificationSnapshots(uid: string): Promise<boolean> {
  const db = adminDb();
  const queries = [
    { query: db.collection("creatorFeed").where("uid", "==", uid), series: false },
    { query: db.collection("stories").where("uid", "==", uid), series: false },
    { query: db.collectionGroup("comments").where("uid", "==", uid), series: false },
    { query: db.collectionGroup("comments").where("userId", "==", uid), series: false },
    { query: db.collectionGroup("savedPosts").where("uid", "==", uid), series: false },
    { query: db.collection("publishedSeries").where("authorId", "==", uid), series: true },
  ];
  const results = await Promise.allSettled(queries.map(async ({ query, series }) => {
    const rows = await query.get();
    for (let start = 0; start < rows.docs.length; start += 400) {
      await db.runTransaction(async tx => {
        const profile = await tx.get(db.collection("users").doc(uid));
        if (!profile.exists) return;
        const p = profile.data()!;
        const expired = !p.verifiedType && !p.isPlatinum && p.verificationExpiresAt
          && Date.parse(p.verificationExpiresAt) <= Date.now();
        const tier = p.isFounder ? "founder" : p.isAdmin ? "admin"
          : p.isVerified && !expired ? (p.verifiedType ?? (p.isPublisher ? "publisher" : "verified")) : null;
        const patch = series ? { authorVerified: !!tier, authorVerifiedType: tier } : {
          isVerified: !!tier, verifiedType: tier === "creator" || tier === "publisher" ? tier : null,
          isPublisher: p.isPublisher === true, isFounder: p.isFounder === true, isAdmin: p.isAdmin === true,
          isFoundingCreator: p.foundingCreator === true,
        };
        rows.docs.slice(start, start + 400).forEach(row => tx.update(row.ref, patch));
      });
    }
  }));
  const failed = results.some(result => result.status === "rejected");
  if (failed) console.error("[verification] Some historical badge snapshots could not be refreshed", { uid });
  return !failed;
}

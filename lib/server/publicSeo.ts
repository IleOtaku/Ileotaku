import "server-only";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { FieldPath, type QueryDocumentSnapshot } from "firebase-admin/firestore";

export const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://ileotaku.com").replace(/\/$/, "");

export interface PublicWorkSeo {
  id: string; title: string; description: string; authorName: string;
  authorHandle: string; authorId: string; coverImage: string;
  format: string; genres: string[]; publishedAt: string;
}
export function publicWork(d: FirebaseFirestore.DocumentData, id: string): PublicWorkSeo | null {
  if (d.isHidden === true || d.status === "draft" || d.status === "rejected") return null;
  // Explicit (R) works stay out of search engines, the sitemap and link previews.
  if (d.ageRating === "R") return null;
  return {
    id, title: String(d.title || "Untitled").slice(0, 200),
    description: String(d.description || d.synopsis || "").slice(0, 400),
    authorName: String(d.authorName || d.penName || "ÍléOtaku creator").slice(0, 120),
    authorHandle: String(d.authorHandle || "").slice(0, 120),
    authorId: String(d.authorId || ""),
    coverImage: String(d.coverImage || ""),
    format: String(d.format || "manga").toLowerCase(),
    genres: Array.isArray(d.genres) ? d.genres.filter((x: unknown) => typeof x === "string").slice(0, 12) : [],
    publishedAt: String(d.publishedAt || ""),
  };
}
export async function seoWork(id: string): Promise<PublicWorkSeo | null> {
  try {
    const snap = await adminDb().collection("publishedSeries").doc(id).get();
    return snap.exists ? publicWork(snap.data()!, snap.id) : null;
  } catch { return null; }
}
export async function seoWorks(maxWorks = 3000): Promise<PublicWorkSeo[]> {
  try {
    // Iterating IDs rather than publishedAt includes imported titles missing
    // that historical field. Sitemap/search cannot discover pages we omit.
    const all: PublicWorkSeo[] = [];
    let cursor: QueryDocumentSnapshot | undefined;
    while (all.length < maxWorks) {
      let request = adminDb().collection("publishedSeries")
        .orderBy(FieldPath.documentId()).limit(Math.min(400, maxWorks - all.length));
      if (cursor) request = request.startAfter(cursor);
      const snap = await request.get();
      const batchSize = Math.min(400, maxWorks - all.length);
      for (const item of snap.docs) {
        const eligible = publicWork(item.data(), item.id);
        if (eligible) all.push(eligible);
      }
      if (snap.empty || snap.size < batchSize) break;
      cursor = snap.docs[snap.docs.length - 1];
    }
    return all.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  } catch { return []; }
}
export function workPath(w: PublicWorkSeo) {
  return w.format === "prose" ? `/story/${encodeURIComponent(w.id)}` : `/manga/${encodeURIComponent(w.id)}`;
}

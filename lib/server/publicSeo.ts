import "server-only";
import { adminDb } from "@/lib/server/firebaseAdmin";

export const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://ileotaku.com").replace(/\/$/, "");

export interface PublicWorkSeo {
  id: string; title: string; description: string; authorName: string;
  authorHandle: string; authorId: string; coverImage: string;
  format: string; genres: string[]; publishedAt: string;
}
export function publicWork(d: FirebaseFirestore.DocumentData, id: string): PublicWorkSeo | null {
  if (d.isHidden === true || d.status === "draft" || d.status === "rejected") return null;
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
export async function seoWorks(limit = 1000): Promise<PublicWorkSeo[]> {
  try {
    const snap = await adminDb().collection("publishedSeries").orderBy("publishedAt", "desc").limit(limit).get();
    return snap.docs.map(x => publicWork(x.data(), x.id)).filter((x): x is PublicWorkSeo => !!x);
  } catch { return []; }
}
export function workPath(w: PublicWorkSeo) {
  return w.format === "prose" ? `/story/${encodeURIComponent(w.id)}` : `/manga/${encodeURIComponent(w.id)}`;
}

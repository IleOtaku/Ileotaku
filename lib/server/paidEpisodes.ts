import "server-only";
import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { profileWithMonetization } from "./monetization";
import { episodePrice, shortPartPrice } from "@/lib/paidMedia";

/** The creator's profile with `monetized` from the server record; null when there's no such user. */
export async function loadAuthor(db: Firestore, uid: unknown): Promise<(DocumentData & { monetized: boolean }) | null> {
  if (typeof uid !== "string" || !uid) return null;
  const snap = await db.collection("users").doc(uid).get();
  return snap.exists ? profileWithMonetization(db, uid, snap.data()) : null;
}

/** What an episode costs now. Only a protected episode can cost anything: a price on a video that
 * still has a public link would be pointless, so it fails free. */
export function priceOfEpisode(ep: DocumentData | undefined, author: DocumentData | null): number {
  if (!ep || ep.protected !== true) return 0;
  return episodePrice(ep.episodeNumber, ep.coins, author);
}

/** Same for an AI Shorts part (creatorFeed post with its video moved to creatorFeedPaid). */
export function priceOfShortPart(post: DocumentData | undefined, author: DocumentData | null): number {
  // A part the server protected never keeps a public link; one that does was never made paid.
  if (!post || post.paidMedia !== true || typeof post.videoUrl === "string") return 0;
  return shortPartPrice(post.seriesPart, post.paidCoins, author);
}

/** Which of these unlock documents exist for the viewer. */
export async function unlockedSet(db: Firestore, uid: string | undefined, unlockIds: string[]): Promise<Set<string>> {
  if (!uid || unlockIds.length === 0) return new Set();
  const col = db.collection("users").doc(uid).collection("unlocked");
  const snaps = await db.getAll(...unlockIds.map((id) => col.doc(id)));
  return new Set(snaps.filter((s) => s.exists).map((s) => s.id));
}

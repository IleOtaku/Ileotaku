/**
 * Missing Features sprint — hashtag follow/discovery. Hashtag extraction, clickable rendering, and
 * the /feed/tag/[tag] destination already existed (see lib/creatorFeed.ts's extractHashtags/
 * getPostsByHashtag and components/ui/MentionText.tsx); this adds the piece that was missing: a
 * `tags/{tag}` collection tracking postCount/followCount, and per-user tag follows at
 * `users/{uid}/followedTags/{tag}` so a followed tag's posts can get a ranking boost
 * (read by the For You ranker, lib/server/feedPool.ts) and the trending list can power the
 * composer's "#" autocomplete.
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import { logError } from "./errorLogger";

const TAGS = "tags";

export interface TagStats {
  tag: string;
  postCount: number;
  followCount: number;
}

function tagDoc(tag: string) {
  return doc(db, TAGS, tag.toLowerCase());
}

function followDoc(uid: string, tag: string) {
  return doc(db, "users", uid, "followedTags", tag.toLowerCase());
}

/** Fire-and-forget: bumps (creating if needed) tags/{tag}.postCount for every unique hashtag on a
 * freshly published post. Called once from createPost() — never blocks the post itself on this. */
export async function bumpTagPostCounts(tags: string[]): Promise<void> {
  await Promise.all(
    tags.map((tag) =>
      setDoc(
        tagDoc(tag),
        { tag: tag.toLowerCase(), postCount: increment(1), createdAt: new Date().toISOString() },
        { merge: true }
      ).catch((error) => logError(error, { operation: "tags.bumpTagPostCounts", tag }))
    )
  );
}

export async function followTag(uid: string, tag: string): Promise<void> {
  const t = tag.toLowerCase();
  try {
    // One atomic batch: firestore.rules only lets followCount move with the caller's own
    // followedTags doc being created in the same write.
    const batch = writeBatch(db);
    batch.set(followDoc(uid, t), { tag: t, followedAt: new Date().toISOString() });
    batch.set(tagDoc(t), { tag: t, followCount: increment(1) }, { merge: true });
    await batch.commit();
  } catch (error) {
    await logError(error, { operation: "tags.followTag", uid, tag: t });
    throw error;
  }
}

export async function unfollowTag(uid: string, tag: string): Promise<void> {
  const t = tag.toLowerCase();
  try {
    const batch = writeBatch(db);
    batch.delete(followDoc(uid, t));
    batch.set(tagDoc(t), { tag: t, followCount: increment(-1) }, { merge: true });
    await batch.commit();
  } catch (error) {
    await logError(error, { operation: "tags.unfollowTag", uid, tag: t });
    throw error;
  }
}

export async function isFollowingTag(uid: string, tag: string): Promise<boolean> {
  try {
    const snap = await getDoc(followDoc(uid, tag));
    return snap.exists();
  } catch {
    return false;
  }
}

/** Every tag `uid` follows, lowercased — the server ranker reads the same subcollection. */
export async function getFollowedTags(uid: string): Promise<string[]> {
  try {
    const snap = await getDocs(collection(db, "users", uid, "followedTags"));
    return snap.docs.map((d) => d.id);
  } catch {
    return [];
  }
}

export async function getTagStats(tag: string): Promise<TagStats> {
  try {
    const snap = await getDoc(tagDoc(tag));
    const data = snap.data();
    return { tag: tag.toLowerCase(), postCount: data?.postCount ?? 0, followCount: data?.followCount ?? 0 };
  } catch {
    return { tag: tag.toLowerCase(), postCount: 0, followCount: 0 };
  }
}

/** Trending tags by postCount — powers the composer's "#" autocomplete dropdown. */
export async function getTrendingTags(cap = 8): Promise<TagStats[]> {
  try {
    const snap = await getDocs(query(collection(db, TAGS), orderBy("postCount", "desc"), limit(cap)));
    return snap.docs.map((d) => ({
      tag: d.id,
      postCount: d.data().postCount ?? 0,
      followCount: d.data().followCount ?? 0,
    }));
  } catch (error) {
    await logError(error, { operation: "tags.getTrendingTags" });
    return [];
  }
}

/** Loads the For You candidate pool and a viewer's context with the Admin SDK. */
import type { Firestore } from "firebase-admin/firestore";
import type { CreatorPost } from "@/types";
import type { ViewerContext } from "./feedRanker";

const FEED = "creatorFeed";
const POOL_SIZE = 400;
const POOL_TTL_MS = 15_000;

let cached: { at: number; posts: CreatorPost[] } | null = null;

function toPost(id: string, d: Record<string, unknown>): CreatorPost {
  return {
    ...(d as unknown as CreatorPost),
    id,
    likes: Array.isArray(d.likes) ? (d.likes as string[]) : [],
    commentCount: typeof d.commentCount === "number" ? d.commentCount : 0,
    viewCount: typeof d.viewCount === "number" ? d.viewCount : 0,
    watchTime: typeof d.watchTime === "number" ? d.watchTime : 0,
    boostLevel: (typeof d.boostLevel === "number" ? d.boostLevel : 0) as CreatorPost["boostLevel"],
    isDraft: d.isDraft === true,
    forYouEligible: d.forYouEligible !== false,
  };
}

/** The newest posts plus anything with an active boost, shared by every viewer for a few seconds. */
export async function loadPool(db: Firestore, now = Date.now()): Promise<CreatorPost[]> {
  if (cached && now - cached.at < POOL_TTL_MS) return cached.posts;
  const [recent, boosted] = await Promise.all([
    db.collection(FEED).orderBy("createdAt", "desc").limit(POOL_SIZE).get(),
    db.collection(FEED).where("boostExpiresAt", ">", new Date(now).toISOString()).limit(100).get(),
  ]);
  const byId = new Map<string, CreatorPost>();
  for (const d of [...recent.docs, ...boosted.docs]) byId.set(d.id, toPost(d.id, d.data()));
  // Reach badges come from the author's account as it is now (verification can be granted or revoked
  // after posting), and banned or suspended authors drop out straight away.
  const uids = [...new Set([...byId.values()].map((p) => p.uid).filter((u) => typeof u === "string" && u.length > 0))];
  const authors = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < uids.length; i += 100) {
    const refs = uids.slice(i, i + 100).map((u) => db.collection("users").doc(u));
    if (refs.length === 0) continue;
    for (const snap of await db.getAll(...refs)) if (snap.exists) authors.set(snap.id, snap.data() ?? {});
  }
  const posts: CreatorPost[] = [];
  for (const post of byId.values()) {
    const a = authors.get(post.uid);
    const suspended = typeof a?.suspendedUntil === "string" && new Date(a.suspendedUntil).getTime() > now;
    if (!a || a.isBanned === true || suspended) continue;
    posts.push({
      ...post,
      isFounder: a.isFounder === true,
      isAdmin: a.isAdmin === true,
      isVerified: a.isVerified === true,
      verifiedType: a.verifiedType === "creator" || a.verifiedType === "publisher" ? a.verifiedType : null,
      isPublisher: a.isPublisher === true,
    });
  }
  cached = { at: now, posts };
  return cached.posts;
}

/** For tests. */
export function clearPoolCache(): void {
  cached = null;
}

export interface ViewerInput {
  seen: string[];
  hiddenPosts: string[];
  hiddenCreators: string[];
  interestTags: Record<string, number>;
  interestCreators: Record<string, number>;
}

export async function loadViewer(db: Firestore, uid: string | undefined, input: ViewerInput): Promise<ViewerContext> {
  let following: string[] = [];
  let followedTags: string[] = [];
  if (uid) {
    const [profile, tags] = await Promise.all([
      db.collection("users").doc(uid).get(),
      db.collection("users").doc(uid).collection("followedTags").limit(200).get(),
    ]);
    const f = profile.data()?.following;
    following = Array.isArray(f) ? f.filter((x): x is string => typeof x === "string") : [];
    followedTags = tags.docs.map((d) => d.id.toLowerCase());
  }
  return {
    uid,
    following: new Set(following),
    followedTags: new Set(followedTags),
    interestTags: input.interestTags,
    interestCreators: input.interestCreators,
    seen: new Set(input.seen),
    hiddenPosts: new Set(input.hiddenPosts),
    hiddenCreators: new Set(input.hiddenCreators),
  };
}

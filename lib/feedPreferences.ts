import type { CreatorPost } from "@/types";

/** Lightweight private preference model. Only the signed-in browser sees it: no
 * hidden browsing profile is uploaded to Firestore or sold to ad systems. */
export type FeedSignal = "completion" | "like" | "save" | "skip" | "notInterested";
export interface FeedInterests {
  tags: Record<string, number>;
  creators: Record<string, number>;
  hiddenPostIds: string[];
  hiddenCreators: string[];
}

const empty = (): FeedInterests => ({ tags: {}, creators: {}, hiddenPostIds: [], hiddenCreators: [] });
const keyFor = (uid: string) => `ileotaku-feed-preferences-v2:${uid}`;
export function getFeedInterests(uid?: string): FeedInterests {
  if (!uid || typeof window === "undefined") return empty();
  try {
    const data = JSON.parse(localStorage.getItem(keyFor(uid)) ?? "null") as Partial<FeedInterests> | null;
    if (!data || typeof data !== "object") return empty();
    return {
      tags: data.tags && typeof data.tags === "object" ? data.tags : {},
      creators: data.creators && typeof data.creators === "object" ? data.creators : {},
      hiddenPostIds: Array.isArray(data.hiddenPostIds) ? data.hiddenPostIds.slice(-500) : [],
      hiddenCreators: Array.isArray(data.hiddenCreators) ? data.hiddenCreators.slice(-150) : [],
    };
  } catch { return empty(); }
}

/** Keeps preferences bounded so the app stays snappy after months of use. */
export function recordFeedSignal(uid: string | undefined, post: Pick<CreatorPost, "id" | "uid" | "hashtags">, signal: FeedSignal): void {
  if (!uid || typeof window === "undefined") return;
  const data = getFeedInterests(uid);
  const points: Record<FeedSignal, number> = { completion: 3, like: 4, save: 5, skip: -1, notInterested: -8 };
  const amount = points[signal];
  if (signal === "notInterested" && !data.hiddenPostIds.includes(post.id)) {
    data.hiddenPostIds.push(post.id);
    data.hiddenPostIds = data.hiddenPostIds.slice(-500);
  }
  data.creators[post.uid] = Math.max(-30, Math.min(30, (data.creators[post.uid] ?? 0) * 0.97 + amount));
  for (const tag of (post.hashtags ?? []).slice(0, 10)) {
    const normalized = tag.toLowerCase();
    if (!normalized) continue;
    data.tags[normalized] = Math.max(-30, Math.min(30, (data.tags[normalized] ?? 0) * 0.97 + amount));
  }
  const prune = (record: Record<string, number>, cap: number) =>
    Object.fromEntries(Object.entries(record).filter(([, score]) => Number.isFinite(score))
      .sort((a,b) => Math.abs(b[1])-Math.abs(a[1])).slice(0,cap));
  data.tags = prune(data.tags, 120);
  data.creators = prune(data.creators, 80);
  try { localStorage.setItem(keyFor(uid), JSON.stringify(data)); } catch { /* Private browsing */ }
}

export function isFeedHidden(uid: string | undefined, post: Pick<CreatorPost,"id"|"uid">): boolean {
  const pref = getFeedInterests(uid);
  return pref.hiddenPostIds.includes(post.id) || pref.hiddenCreators.includes(post.uid);
}

const seenKey = (uid?: string) => `ileotaku-feed-seen-v1:${uid ?? "guest"}`;

/** Posts this device has already shown, newest last, so For You can avoid repeating them. Stays on the device. */
export function getSeenPostIds(uid?: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const list = JSON.parse(localStorage.getItem(seenKey(uid)) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(-500) : [];
  } catch { return []; }
}

export function markPostSeen(uid: string | undefined, postId: string): void {
  if (typeof window === "undefined") return;
  try {
    const list = getSeenPostIds(uid).filter((id) => id !== postId);
    list.push(postId);
    localStorage.setItem(seenKey(uid), JSON.stringify(list.slice(-500)));
  } catch { /* Private browsing */ }
}

/** Loads the For You candidate pool and a viewer's context with the Admin SDK. */
import type { Firestore } from "firebase-admin/firestore";
import type { CreatorPost } from "@/types";
import type { ViewerContext } from "./feedRanker";
import { isAiShort } from "@/lib/aiShorts";
import { CONTENT_REPORT_REASONS, REPORT_HOLD_THRESHOLD, viewerMaturity } from "@/lib/contentRatings";

const FEED = "creatorFeed";
const POOL_SIZE = 400;
const POOL_TTL_MS = 15_000;

let cached: { at: number; posts: CreatorPost[] } | null = null;

export function toPost(id: string, d: Record<string, unknown>): CreatorPost {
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

/** Reach badges come from the author's account as it is now (verification can be granted or
 * revoked after posting), and banned or suspended authors drop out straight away. */
async function withAuthors(db: Firestore, byId: Map<string, CreatorPost>, now: number): Promise<CreatorPost[]> {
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
  return posts;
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
  cached = { at: now, posts: await withAuthors(db, byId, now) };
  return cached.posts;
}

let aiCached: { at: number; posts: CreatorPost[] } | null = null;

/**
 * The AI Shorts tab's candidates (lib/aiShorts.ts): the newest AI videos. Uses the
 * (aiGenerated, createdAt) index; until that index exists, falls back to the AI videos in the
 * main pool so the tab still works.
 */
export async function loadAiPool(db: Firestore, now = Date.now()): Promise<CreatorPost[]> {
  if (aiCached && now - aiCached.at < POOL_TTL_MS) return aiCached.posts;
  const byId = new Map<string, CreatorPost>();
  try {
    const snap = await db.collection(FEED).where("aiGenerated", "==", true).orderBy("createdAt", "desc").limit(POOL_SIZE).get();
    for (const d of snap.docs) byId.set(d.id, toPost(d.id, d.data()));
  } catch {
    // Missing index (FAILED_PRECONDITION) or a transient error: use what the main pool has.
  }
  for (const post of await loadPool(db, now)) if (!byId.has(post.id) && post.aiGenerated === true) byId.set(post.id, post);
  for (const [id, post] of Array.from(byId)) if (!isAiShort(post)) byId.delete(id);
  aiCached = { at: now, posts: await withAuthors(db, byId, now) };
  return aiCached.posts;
}

let heldCached: { at: number; ids: Set<string> } | null = null;

/** Pure: posts with open content reports from at least REPORT_HOLD_THRESHOLD different people. */
export function heldFromReports(reports: Array<Record<string, unknown>>): Set<string> {
  const reporters = new Map<string, Set<string>>();
  const reasons = new Set<string>(CONTENT_REPORT_REASONS);
  for (const r of reports) {
    if (r.targetType !== "post" || r.status !== "pending" || typeof r.targetId !== "string") continue;
    if (typeof r.reason !== "string" || !reasons.has(r.reason) || typeof r.reporterId !== "string") continue;
    const set = reporters.get(r.targetId) ?? new Set<string>();
    set.add(r.reporterId);
    reporters.set(r.targetId, set);
  }
  return new Set([...reporters].filter(([, who]) => who.size >= REPORT_HOLD_THRESHOLD).map(([id]) => id));
}

/** Posts held out of For You and AI Shorts until a moderator reviews their reports. */
export async function loadHeldPosts(db: Firestore, now = Date.now()): Promise<Set<string>> {
  if (heldCached && now - heldCached.at < POOL_TTL_MS) return heldCached.ids;
  try {
    const snap = await db.collection("reports").where("status", "==", "pending").limit(2000).get();
    heldCached = { at: now, ids: heldFromReports(snap.docs.map((d) => d.data())) };
  } catch {
    heldCached = { at: now, ids: heldCached?.ids ?? new Set() };
  }
  return heldCached.ids;
}

/** For tests. */
export function clearPoolCache(): void {
  cached = null;
  aiCached = null;
  heldCached = null;
}

export interface ViewerInput {
  seen: string[];
  hiddenPosts: string[];
  hiddenCreators: string[];
  interestTags: Record<string, number>;
  interestCreators: Record<string, number>;
  features?: Record<string, number>;
  recent?: string[];
}

export async function loadViewer(db: Firestore, uid: string | undefined, input: ViewerInput): Promise<ViewerContext> {
  let following: string[] = [];
  let followedTags: string[] = [];
  let maturity: ViewerContext["maturity"] = "general";
  if (uid) {
    const [profile, tags] = await Promise.all([
      db.collection("users").doc(uid).get(),
      db.collection("users").doc(uid).collection("followedTags").limit(200).get(),
    ]);
    const f = profile.data()?.following;
    following = Array.isArray(f) ? f.filter((x): x is string => typeof x === "string") : [];
    followedTags = tags.docs.map((d) => d.id.toLowerCase());
    maturity = viewerMaturity(profile.data() ?? null);
  }
  return {
    uid,
    following: new Set(following),
    followedTags: new Set(followedTags),
    interestTags: input.interestTags,
    interestCreators: input.interestCreators,
    features: input.features ?? {},
    recent: new Set(input.recent ?? []),
    seen: new Set(input.seen),
    hiddenPosts: new Set(input.hiddenPosts),
    hiddenCreators: new Set(input.hiddenCreators),
    maturity,
    heldPosts: await loadHeldPosts(db),
  };
}

/**
 * Server side of feed search (lib/feedSearch.ts has the shared text rules): candidate retrieval
 * from Firestore, the Top / Videos / Users / Sounds / Hashtags tabs, autocomplete, trending
 * searches, and the click log that powers "Others searched for".
 *
 * Every result is public data, filtered the way the For You pool filters (no drafts, nothing
 * from banned or suspended authors, nothing an admin pulled from For You).
 */
import { FieldPath, FieldValue, type Firestore } from "firebase-admin/firestore";
import { asMaturity, isRemoved } from "@/lib/contentRatings";
import { normalizeText, queryKey, queryTokens, rankSearchResults, searchWords, type RankablePost } from "@/lib/feedSearch";

const FEED = "creatorFeed";

export interface SearchVideo extends RankablePost {
  uid: string;
  videoUrl?: string;
  videoPosterUrl?: string;
  videoCoverUrl?: string;
  attachments?: string[];
  mediaType?: string;
  soundId?: string;
  soundArt?: string;
  photoURL?: string;
}
export interface SearchUser { uid: string; displayName: string; handle?: string; photoURL?: string; isVerified?: boolean; verifiedType?: string | null; isCreator?: boolean; followerCount: number }
export interface SearchSound { id: string; title: string; artist?: string; albumArt?: string; uploaderHandle?: string; usageCount: number; isSong?: boolean; spotifyTrackId?: string }
export interface SearchTag { tag: string; postCount: number }

const PUBLIC_POST_FIELDS = [
  "uid", "displayName", "handle", "photoURL", "content", "hashtags", "createdAt", "viewCount", "uniqueViewers",
  "commentCount", "shareCount", "completedViews", "videoUrl", "videoPosterUrl", "videoCoverUrl", "attachments", "mediaType",
  "soundId", "soundTitle", "soundArtist", "soundArt", "taggedSeriesTitle", "videoDuration",
  "isVerified", "verifiedType",
] as const;

function pick(id: string, d: Record<string, unknown>): SearchVideo & { isDraft?: boolean; forYouEligible?: boolean } {
  const out: Record<string, unknown> = { id };
  for (const k of PUBLIC_POST_FIELDS) if (d[k] !== undefined) out[k] = d[k];
  // Likes go out as a count, not as the list of who liked.
  out.likeCount = Array.isArray(d.likes) ? (d.likes as unknown[]).length : 0;
  return out as unknown as SearchVideo;
}

async function visibleAuthors(db: Firestore, uids: string[], now: number): Promise<Set<string>> {
  const ok = new Set<string>();
  const unique = [...new Set(uids)].filter(Boolean);
  for (let i = 0; i < unique.length; i += 100) {
    const snaps = await db.getAll(...unique.slice(i, i + 100).map((u) => db.collection("users").doc(u)));
    for (const s of snaps) {
      const a = s.data();
      const suspended = typeof a?.suspendedUntil === "string" && Date.parse(a.suspendedUntil) > now;
      if (a && a.isBanned !== true && !suspended) ok.add(s.id);
    }
  }
  return ok;
}

/** Sounds whose title (or artist) starts with the query, most used first. */
export async function searchSounds(db: Firestore, query: string, take = 20): Promise<SearchSound[]> {
  const key = normalizeText(query).replace(/^[#@]+/, "");
  const words = searchWords(query);
  if (key.length < 2 || !words.length) return [];
  const [byTitle, byArtist] = await Promise.all([
    db.collection("sounds").where("titleLower", ">=", key).where("titleLower", "<", key + "\uf8ff").limit(40).get(),
    db.collection("sounds").where("artistLower", ">=", key).where("artistLower", "<", key + "\uf8ff").limit(20).get(),
  ]);
  const byId = new Map<string, SearchSound>();
  for (const d of [...byTitle.docs, ...byArtist.docs]) {
    const s = d.data();
    if (s.isPublic === false) continue;
    byId.set(d.id, {
      id: d.id, title: String(s.title ?? ""), usageCount: Number(s.usageCount ?? 0),
      ...(s.artist ? { artist: String(s.artist) } : {}), ...(s.albumArt ? { albumArt: String(s.albumArt) } : {}),
      ...(s.uploaderHandle ? { uploaderHandle: String(s.uploaderHandle) } : {}),
      ...(s.isSong ? { isSong: true } : {}), ...(s.spotifyTrackId ? { spotifyTrackId: String(s.spotifyTrackId) } : {}),
    });
  }
  // Generic "original sound - @x" titles only match on the handle, never on "original"/"sound".
  return [...byId.values()]
    .filter((s) => words.some((w) => searchWords(`${s.title} ${s.artist ?? ""}`).some((x) => x.startsWith(w))))
    .sort((a, b) => Number(b.isSong ?? false) - Number(a.isSong ?? false) || b.usageCount - a.usageCount)
    .slice(0, take);
}

export async function searchUsers(db: Firestore, query: string, take = 20): Promise<SearchUser[]> {
  const key = normalizeText(query).replace(/^[#@]+/, "").replace(/\s+/g, "");
  const nameKey = query.trim().replace(/^@/, "").toLowerCase();
  if (key.length < 1) return [];
  const [byHandle, byName] = await Promise.all([
    db.collection("users").where("handleLower", ">=", key).where("handleLower", "<", key + "\uf8ff").limit(25).get(),
    db.collection("users").where("displayNameLower", ">=", nameKey).where("displayNameLower", "<", nameKey + "\uf8ff").limit(25).get(),
  ]);
  const now = Date.now();
  const byId = new Map<string, SearchUser>();
  for (const d of [...byHandle.docs, ...byName.docs]) {
    const u = d.data();
    const suspended = typeof u.suspendedUntil === "string" && Date.parse(u.suspendedUntil) > now;
    if (u.isBanned === true || suspended || u.deleted === true) continue;
    byId.set(d.id, {
      uid: d.id, displayName: String(u.displayName ?? ""), followerCount: Array.isArray(u.followers) ? u.followers.length : 0,
      ...(u.handle ? { handle: String(u.handle) } : {}), ...(u.photoURL ? { photoURL: String(u.photoURL) } : {}),
      isVerified: u.isVerified === true, verifiedType: u.verifiedType ?? null, isCreator: u.isCreator === true,
    });
  }
  return [...byId.values()]
    .sort((a, b) => Number((b.handle ?? "").toLowerCase() === key) - Number((a.handle ?? "").toLowerCase() === key) ||
      Number(!!b.isVerified) - Number(!!a.isVerified) || b.followerCount - a.followerCount)
    .slice(0, take);
}

export async function searchTags(db: Firestore, query: string, take = 20): Promise<SearchTag[]> {
  const key = normalizeText(query).replace(/^#+/, "").replace(/\s+/g, "");
  if (key.length < 1) return [];
  const snap = await db.collection("tags").where("tag", ">=", key).where("tag", "<", key + "\uf8ff").limit(40).get();
  return snap.docs
    .map((d) => ({ tag: String(d.data().tag ?? d.id), postCount: Number(d.data().postCount ?? 0) }))
    .filter((t) => t.postCount > 0)
    .sort((a, b) => Number(b.tag === key) - Number(a.tag === key) || b.postCount - a.postCount)
    .slice(0, take);
}

/**
 * Every video relevant to the query: posts whose search tokens match, posts carrying a matching
 * hashtag (older posts without tokens too), and posts using a sound the query names. Then ranked
 * by relevance × quality × freshness.
 */
export async function searchVideos(db: Firestore, query: string, opts: { take?: number; sounds?: SearchSound[] } = {}): Promise<SearchVideo[]> {
  const take = opts.take ?? 60;
  const tokens = queryTokens(query);
  if (!tokens.length) return [];
  const words = searchWords(query);
  const sounds = opts.sounds ?? (await searchSounds(db, query, 5));
  const soundIds = sounds.slice(0, 10).map((s) => s.id);
  const [byTokens, byTags, bySound] = await Promise.all([
    db.collection(FEED).where("searchTokens", "array-contains-any", tokens).limit(300).get(),
    db.collection(FEED).where("hashtags", "array-contains-any", words.slice(0, 10)).limit(150).get(),
    soundIds.length ? db.collection(FEED).where("soundId", "in", soundIds).limit(150).get() : Promise.resolve(null),
  ]);
  const byId = new Map<string, ReturnType<typeof pick>>();
  for (const d of [...byTokens.docs, ...byTags.docs, ...(bySound?.docs ?? [])]) {
    const data = d.data();
    if (data.isDraft === true || data.forYouEligible === false || data.paidMedia === true) continue;
    // Results are cached publicly, so only general-rated, live posts are searchable.
    if (asMaturity(data.maturity) !== "general" || isRemoved(data)) continue;
    if (!data.videoUrl && !(Array.isArray(data.attachments) && data.attachments.length)) continue; // videos and photo posts
    byId.set(d.id, pick(d.id, data));
  }
  const now = Date.now();
  const authors = await visibleAuthors(db, [...byId.values()].map((p) => p.uid), now);
  const candidates = [...byId.values()].filter((p) => authors.has(p.uid));
  // Posts that use a sound the query named are relevant even if the caption never says it.
  const soundTitles = new Map(sounds.map((s) => [s.id, s]));
  const ranked = rankSearchResults(
    candidates.map((p) => {
      const s = p.soundId ? soundTitles.get(p.soundId) : undefined;
      return s && !p.soundArtist ? { ...p, soundTitle: s.title, soundArtist: s.artist } : p;
    }),
    query,
    now,
  );
  return ranked.slice(0, take);
}

/* ------------------------------ Query log ------------------------------ */

const QUERIES = "searchQueries";
const QUERY_USERS = "searchQueryUsers";
/** A query only shows up as a suggestion to others once this many different people searched it,
 * so one account can't plant suggestions. */
export const SUGGEST_MIN_USERS = 2;

function queryDocId(key: string): string {
  return key.replace(/\//g, " ").slice(0, 60) || "_";
}

/** Records a signed-in user's search (once per person per query for the distinct-user count). */
export async function logSearch(db: Firestore, uid: string, rawQuery: string, now = new Date().toISOString()): Promise<void> {
  const key = queryKey(rawQuery);
  if (key.length < 2 || key.length > 60 || !searchWords(rawQuery).length) return;
  const id = queryDocId(key);
  const ref = db.collection(QUERIES).doc(id);
  const mark = db.collection(QUERY_USERS).doc(`${id}__${uid}`.slice(0, 1400));
  await db.runTransaction(async (tx) => {
    const seen = await tx.get(mark);
    tx.set(ref, {
      key, q: rawQuery.trim().replace(/\s+/g, " ").slice(0, 60).toLowerCase(), count: FieldValue.increment(1), lastAt: now,
      ...(seen.exists ? {} : { users: FieldValue.increment(1) }),
    }, { merge: true });
    if (!seen.exists) tx.set(mark, { at: now });
  });
}

/** A viewer opened a video from a search: that query becomes one of the video's "Others searched
 * for" terms (top 12 kept per video). */
export async function logSearchClick(db: Firestore, uid: string, rawQuery: string, postId: string): Promise<void> {
  const key = queryKey(rawQuery);
  if (key.length < 2 || !searchWords(rawQuery).length) return;
  const mark = db.collection(QUERY_USERS).doc(`click__${postId}__${queryDocId(key)}__${uid}`.slice(0, 1400));
  const postRef = db.collection(FEED).doc(postId);
  await db.runTransaction(async (tx) => {
    const [seen, post] = await Promise.all([tx.get(mark), tx.get(postRef)]);
    if (seen.exists || !post.exists || post.data()?.uid === uid) return;
    const current = (post.data()?.searchedFor ?? {}) as Record<string, number>;
    if (!(key in current) && Object.keys(current).length >= 12) {
      const [weakest, n] = Object.entries(current).sort((a, b) => a[1] - b[1])[0];
      if (n > 1) return; // established terms keep their place
      tx.update(postRef, new FieldPath("searchedFor", key), FieldValue.increment(1), new FieldPath("searchedFor", weakest), FieldValue.delete());
    } else {
      tx.update(postRef, new FieldPath("searchedFor", key), FieldValue.increment(1));
    }
    tx.set(mark, { at: new Date().toISOString() });
  });
}

export interface Suggestion { text: string; kind: "query" | "hashtag" | "user" | "sound" }

/** Autocomplete while typing: popular searches that start with what was typed, then hashtags,
 * creators and sounds. */
export async function suggest(db: Firestore, rawQuery: string): Promise<Suggestion[]> {
  const key = queryKey(rawQuery);
  if (key.length < 1) return [];
  const [queries, tags, users, sounds] = await Promise.all([
    db.collection(QUERIES).where("key", ">=", key).where("key", "<", key + "\uf8ff").limit(40).get(),
    searchTags(db, key, 4),
    searchUsers(db, rawQuery, 3),
    key.length >= 2 ? searchSounds(db, rawQuery, 3) : Promise.resolve([] as SearchSound[]),
  ]);
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  const add = (text: string, kind: Suggestion["kind"]) => {
    const k = queryKey(text);
    if (!k || seen.has(k + kind)) return;
    seen.add(k + kind);
    out.push({ text, kind });
  };
  queries.docs
    .map((d) => d.data())
    .filter((d) => Number(d.users ?? 0) >= SUGGEST_MIN_USERS)
    .sort((a, b) => Number(b.users ?? 0) - Number(a.users ?? 0) || Number(b.count ?? 0) - Number(a.count ?? 0))
    .slice(0, 6)
    .forEach((d) => add(String(d.q ?? d.key), "query"));
  tags.forEach((t) => add(`#${t.tag}`, "hashtag"));
  users.forEach((u) => add(u.handle ? `@${u.handle}` : u.displayName, "user"));
  sounds.forEach((s) => add(s.artist ? `${s.title} ${s.artist.split(",")[0]}` : s.title, "sound"));
  return out.slice(0, 10);
}

/** What people searched most in the last week (shown before typing anything). */
export async function trendingSearches(db: Firestore, take = 10, now = Date.now()): Promise<string[]> {
  const snap = await db.collection(QUERIES).orderBy("users", "desc").limit(80).get();
  const weekAgo = now - 7 * 86_400_000;
  return snap.docs
    .map((d) => d.data())
    .filter((d) => Number(d.users ?? 0) >= SUGGEST_MIN_USERS && Date.parse(String(d.lastAt ?? "")) >= weekAgo)
    .slice(0, take)
    .map((d) => String(d.q ?? d.key));
}

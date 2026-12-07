/**
 * Feed search, TikTok style: a query finds every video whose caption, hashtags, sound (title and
 * artist) or creator matches, ranked by how well it matches and how well it is doing.
 *
 * Firestore has no full-text search, so each post carries `searchTokens`: its normalised words
 * plus their prefixes (so "naru" finds "naruto" while typing). A search pulls candidates with one
 * `array-contains-any` query, then this module re-scores them against the post's real text, so a
 * post can't climb results by stuffing tokens it doesn't actually contain.
 *
 * Shared by the browser (createPost writes the tokens) and the server (search API, sound renames).
 */

/** Lowercase, accents folded (Yorùbá → yoruba), punctuation to spaces. Keeps letters of any
 * script and digits. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_#@\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "is", "it", "my", "me", "by", "at", "be", "this", "that", "with", "original", "sound"]);

/** Distinct words worth indexing: no stop words, no 1-letter tokens, at most 24 characters. */
export function searchWords(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of normalizeText(text).split(" ")) {
    const w = raw.replace(/^[#@]+/, "").slice(0, 24);
    if (w.length < 2 || STOP.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

export const MAX_SEARCH_TOKENS = 200;
const MIN_PREFIX = 2;
const MAX_PREFIX = 10;

export interface SearchablePost {
  content?: string;
  hashtags?: string[];
  soundTitle?: string;
  soundArtist?: string;
  handle?: string;
  displayName?: string;
  taggedSeriesTitle?: string;
}

/** Words then prefixes, capped, so the most specific tokens survive the cap. */
export function postSearchTokens(post: SearchablePost): string[] {
  const words = [
    ...searchWords([post.content, ...(post.hashtags ?? []).map((t) => "#" + t)].join(" ")),
    ...searchWords(post.soundTitle ?? ""),
    ...searchWords(post.soundArtist ?? ""),
    ...searchWords(post.handle ?? ""),
    ...searchWords(post.displayName ?? ""),
    ...searchWords(post.taggedSeriesTitle ?? ""),
  ];
  const set = new Set<string>(words);
  for (const w of words) {
    for (let n = MIN_PREFIX; n < Math.min(w.length, MAX_PREFIX + 1); n++) {
      if (set.size >= MAX_SEARCH_TOKENS) break;
      set.add(w.slice(0, n));
    }
  }
  return Array.from(set).slice(0, MAX_SEARCH_TOKENS);
}

/** Query → up to 10 tokens for `array-contains-any` (Firestore's limit), longest words first. */
export function queryTokens(query: string): string[] {
  return searchWords(query)
    .map((w) => w.slice(0, MAX_PREFIX))
    .sort((a, b) => b.length - a.length)
    .slice(0, 10);
}

/** Key a query is logged and suggested under. */
export function queryKey(query: string): string {
  return normalizeText(query).replace(/^[#@]+/, "").slice(0, 60);
}

export interface RankablePost extends SearchablePost {
  id: string;
  createdAt?: string;
  viewCount?: number;
  likes?: string[];
  /** Like count when the list itself isn't sent (search results). */
  likeCount?: number;
  commentCount?: number;
  shareCount?: number;
  completedViews?: number;
  uniqueViewers?: number;
}

export interface Relevance {
  score: number;
  /** Fraction of the query's words the post really contains (0–1). */
  matched: number;
}

/** How well a post answers a query, from its real text. Captions and hashtags count most, then
 * the sound, then the creator. An exact phrase or exact hashtag is a strong signal; a prefix of
 * the last word (still typing) is a weak one. */
export function relevance(post: SearchablePost, query: string): Relevance {
  const words = searchWords(query);
  if (!words.length) return { score: 0, matched: 0 };
  const caption = normalizeText(post.content ?? "");
  const captionWords = new Set(searchWords(post.content ?? ""));
  const tags = new Set((post.hashtags ?? []).map((t) => normalizeText(t)));
  const sound = new Set(searchWords(`${post.soundTitle ?? ""} ${post.soundArtist ?? ""}`));
  const creator = new Set(searchWords(`${post.handle ?? ""} ${post.displayName ?? ""}`));
  const series = new Set(searchWords(post.taggedSeriesTitle ?? ""));
  const hasPrefix = (set: Set<string>, w: string) => { for (const x of set) if (x.startsWith(w)) return true; return false; };
  let score = 0;
  let hits = 0;
  words.forEach((w, i) => {
    const last = i === words.length - 1;
    let s = 0;
    if (tags.has(w)) s = Math.max(s, 3);
    if (captionWords.has(w)) s = Math.max(s, 2.5);
    if (sound.has(w)) s = Math.max(s, 2.2);
    if (series.has(w)) s = Math.max(s, 2);
    if (creator.has(w)) s = Math.max(s, 1.8);
    if (!s && last && w.length >= MIN_PREFIX &&
      (hasPrefix(captionWords, w) || hasPrefix(tags, w) || hasPrefix(sound, w) || hasPrefix(creator, w) || hasPrefix(series, w))) s = 1;
    if (s) hits++;
    score += s;
  });
  const phrase = normalizeText(query).replace(/^[#@]+/, "");
  if (words.length > 1 && caption.includes(phrase)) score += 3;
  if (tags.has(phrase.replace(/\s+/g, ""))) score += 2;
  if (normalizeText(post.soundTitle ?? "").includes(phrase) && phrase.length > 3) score += 2;
  return { score, matched: hits / words.length };
}

/** Engagement quality on a 0–1 scale: views (log), like/comment/share rates, completions. Rates
 * are smoothed (as if every video started with 100 quiet views) so two likes on ten views don't
 * outrank a video thousands of people watched. */
export function quality(post: RankablePost): number {
  const views = Math.max(post.viewCount ?? 0, post.uniqueViewers ?? 0, 0);
  const likes = post.likeCount ?? post.likes?.length ?? 0;
  const rate = (likes + 2 * (post.commentCount ?? 0) + 3 * (post.shareCount ?? 0)) / (views + 100);
  const completion = (post.completedViews ?? 0) / (views + 20);
  return Math.min(1, Math.log10(views + 1) / 6) * 0.45 + Math.min(1, rate * 4) * 0.35 + Math.min(1, completion) * 0.2;
}

function freshness(createdAt: string | undefined, now: number): number {
  const t = createdAt ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(t)) return 0;
  const days = Math.max(0, (now - t) / 86_400_000);
  return Math.exp(-days / 30);
}

/** Final order: relevance first (only posts matching most of the query qualify), then quality,
 * then freshness — what TikTok calls "Top". */
export function rankSearchResults<T extends RankablePost>(posts: T[], query: string, now = Date.now()): T[] {
  const words = searchWords(query).length;
  const need = words <= 1 ? 1 : words === 2 ? 0.5 : 0.6;
  return posts
    .map((p) => ({ p, r: relevance(p, query) }))
    .filter(({ r }) => r.score > 0 && r.matched >= need)
    .map(({ p, r }) => ({ p, s: r.score * (0.55 + 0.45 * r.matched) + 3 * quality(p) + 1.5 * freshness(p.createdAt, now) }))
    .sort((a, b) => b.s - a.s)
    .map(({ p }) => p);
}

/** Search suggestions under a video: what people actually searched before opening it ("Others
 * searched for", `searched: true`), then phrases from the video itself (its song, its hashtags). */
export function relatedSearches(
  post: SearchablePost & { searchedFor?: Record<string, number> },
  max = 3,
): Array<{ query: string; searched: boolean }> {
  const out: Array<{ query: string; searched: boolean }> = [];
  const add = (q: string, searched: boolean) => {
    const k = queryKey(q);
    if (k.length >= 2 && !out.some((x) => queryKey(x.query) === k)) out.push({ query: q.trim(), searched });
  };
  Object.entries(post.searchedFor ?? {})
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .forEach(([q]) => add(q, true));
  const generic = /^(original sound|sound by)\b/i;
  if (post.soundTitle && !generic.test(post.soundTitle)) add(post.soundArtist ? `${post.soundTitle} ${post.soundArtist.split(",")[0]}` : post.soundTitle, false);
  for (const t of post.hashtags ?? []) add(t, false);
  return out.slice(0, max);
}

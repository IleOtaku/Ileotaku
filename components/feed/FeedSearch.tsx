"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Clock, Hash, Heart, Loader2, Music2, Play, Search, TrendingUp, User, X } from "lucide-react";
import { useUiText } from "@/lib/uiCopy";
import { auth } from "@/lib/firebase";
import { getPostsByIds } from "@/lib/creatorFeed";
import { getVideoThumbnail } from "@/lib/cloudinary";
import { formatCount } from "@/lib/formatCount";
import { getUserProfileUrl } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import CreatorPostsViewer from "@/components/creator/CreatorPostsViewer";
import AddToSpotifyButton from "./AddToSpotifyButton";
import type { CreatorPost } from "@/types";

type Tab = "top" | "videos" | "users" | "sounds" | "hashtags";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "top", label: "Top" }, { id: "videos", label: "Videos" }, { id: "users", label: "Users" },
  { id: "sounds", label: "Sounds" }, { id: "hashtags", label: "Hashtags" },
];

interface Video {
  id: string; uid: string; displayName?: string; handle?: string; photoURL?: string; content?: string;
  videoUrl?: string; videoPosterUrl?: string; videoCoverUrl?: string; attachments?: string[];
  likeCount?: number; viewCount?: number; soundTitle?: string; soundArtist?: string;
}
interface UserHit { uid: string; displayName: string; handle?: string; photoURL?: string; followerCount: number; isCreator?: boolean; isVerified?: boolean }
interface SoundHit { id: string; title: string; artist?: string; albumArt?: string; uploaderHandle?: string; usageCount: number; isSong?: boolean; spotifyTrackId?: string }
interface TagHit { tag: string; postCount: number }
interface Results { videos?: Video[]; users?: UserHit[]; sounds?: SoundHit[]; hashtags?: TagHit[] }
interface Suggestion { text: string; kind: "query" | "hashtag" | "user" | "sound" }

const RECENT_KEY = "ileotaku.feedSearch.recent";
function readRecent(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]").filter((x: unknown) => typeof x === "string").slice(0, 8); } catch { return []; }
}
function saveRecent(list: string[]) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8))); } catch { /* private mode */ }
}

async function logSearch(q: string, postId?: string) {
  const user = auth.currentUser;
  if (!user) return;
  try {
    await fetch("/api/search/log", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify(postId ? { q, postId } : { q }),
      keepalive: true,
    });
  } catch { /* best effort */ }
}

function poster(v: Video): string | undefined {
  if (v.videoCoverUrl) return v.videoCoverUrl;
  if (v.videoUrl) return getVideoThumbnail(v.videoUrl);
  return v.attachments?.[0] ?? v.videoPosterUrl;
}

/**
 * TikTok-style feed search. Suggestions while typing (popular searches, hashtags, creators,
 * sounds), recent and trending searches before typing, and results in Top / Videos / Users /
 * Sounds / Hashtags tabs. Every video that matches the caption, hashtags, sound or creator is
 * found server-side (app/api/search/feed); opening one plays the results as a swipeable feed and
 * teaches that video its "Others searched for" term.
 *
 * Used as an overlay on the feed (open/onClose) and as the /feed/search page (`page`).
 */
export default function FeedSearch({ open, onClose, initialQuery = "", initialTab = "top", page = false }: {
  open: boolean; onClose: () => void; initialQuery?: string; initialTab?: Tab; page?: boolean;
}) {
  const ui = useUiText();
  const [input, setInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [results, setResults] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [focused, setFocused] = useState(!initialQuery);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [trending, setTrending] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [viewer, setViewer] = useState<{ posts: CreatorPost[]; index: number } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setRecent(readRecent());
    void fetch("/api/search/suggest").then((r) => (r.ok ? r.json() : null)).then((d) => d?.trending && setTrending(d.trending)).catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function key(e: KeyboardEvent) { if (e.key === "Escape" && !viewer) onClose(); }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, onClose, viewer]);

  // Autocomplete, debounced.
  useEffect(() => {
    const q = input.trim();
    if (!focused || !q) { setSuggestions([]); return; }
    const timer = setTimeout(() => {
      void fetch(`/api/search/suggest?q=${encodeURIComponent(q)}`).then((r) => (r.ok ? r.json() : null))
        .then((d) => setSuggestions(d?.suggestions ?? [])).catch(() => setSuggestions([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [input, focused]);

  // Results for the committed query and tab.
  useEffect(() => {
    if (!open || !query) { setResults(null); return; }
    let active = true;
    setLoading(true);
    setError(false);
    fetch(`/api/search/feed?q=${encodeURIComponent(query)}&tab=${tab}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Results) => active && setResults(d))
      .catch(() => active && setError(true))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [open, query, tab]);

  const submit = useCallback((raw: string, nextTab?: Tab) => {
    const q = raw.trim().slice(0, 80);
    if (!q) return;
    setInput(q);
    setQuery(q);
    setFocused(false);
    inputRef.current?.blur();
    const t = nextTab ?? (q.startsWith("@") ? "users" : q.startsWith("#") ? "top" : tab);
    setTab(t);
    const list = [q, ...readRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())];
    saveRecent(list);
    setRecent(list.slice(0, 8));
    void logSearch(q);
    if (page) window.history.replaceState(null, "", `/feed/search?q=${encodeURIComponent(q)}${t !== "top" ? `&tab=${t}` : ""}`);
  }, [tab, page]);

  async function openVideo(videos: Video[], index: number) {
    const target = videos[index];
    setOpening(target.id);
    void logSearch(query, target.id);
    try {
      const posts = await getPostsByIds(videos.map((v) => v.id));
      const at = Math.max(0, posts.findIndex((p) => p.id === target.id));
      if (posts.length) setViewer({ posts, index: at });
    } finally {
      setOpening(null);
    }
  }

  if (!open) return null;
  const showSuggestions = focused && input.trim().length > 0;
  const showLanding = (focused && !input.trim()) || !query;

  const videoGrid = (videos: Video[]) => (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {videos.map((v, i) => (
        <button key={v.id} type="button" onClick={() => void openVideo(videos, i)} className="group text-left" data-testid="feed-search-video">
          <div className="relative aspect-[3/4] overflow-hidden rounded-lg bg-white/10">
            {poster(v) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={poster(v)} alt="" loading="lazy" className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]" />
            )}
            <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 font-noto text-[11px] font-semibold text-white drop-shadow">
              <Play className="h-3 w-3 fill-white" /> {formatCount(v.viewCount ?? 0)}
            </span>
            {opening === v.id && <span className="absolute inset-0 flex items-center justify-center bg-black/40"><Loader2 className="h-6 w-6 animate-spin" /></span>}
          </div>
          <p className="mt-1.5 line-clamp-2 font-noto text-[13px] leading-snug text-white/90">{v.content || v.soundTitle || ""}</p>
          <div className="mt-1 flex items-center gap-1.5 font-noto text-[11px] text-white/60">
            <Avatar uid={v.uid} photoURL={v.photoURL} displayName={v.displayName ?? ""} size={16} />
            <span className="min-w-0 flex-1 truncate">{v.handle ? `@${v.handle}` : v.displayName}</span>
            <Heart className="h-3 w-3" /> {formatCount(v.likeCount ?? 0)}
          </div>
        </button>
      ))}
    </div>
  );
  const userRow = (u: UserHit) => (
    <Link key={u.uid} href={getUserProfileUrl({ uid: u.uid, isCreator: u.isCreator, handle: u.handle })} onClick={onClose}
      className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/5" data-testid="feed-search-user">
      <Avatar uid={u.uid} photoURL={u.photoURL} displayName={u.displayName} size={44} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-syne text-sm font-semibold">{u.displayName}</span>
        <span className="block truncate font-noto text-xs text-white/60">{u.handle ? `@${u.handle} · ` : ""}{formatCount(u.followerCount)} followers</span>
      </span>
    </Link>
  );
  const soundRow = (s: SoundHit) => (
    <div key={s.id} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/5" data-testid="feed-search-sound">
      <Link href={`/sound/${encodeURIComponent(s.id)}`} onClick={onClose} className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/10">
          {s.albumArt
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={s.albumArt} alt="" className="h-full w-full object-cover" />
            : <Music2 className="h-5 w-5 text-gold" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-syne text-sm font-semibold">{s.title}</span>
          <span className="block truncate font-noto text-xs text-white/60">{s.artist || (s.uploaderHandle ? `@${s.uploaderHandle}` : "")} · {formatCount(s.usageCount)} videos</span>
        </span>
      </Link>
      {s.spotifyTrackId && <AddToSpotifyButton trackId={s.spotifyTrackId} variant="overlay" />}
    </div>
  );
  const tagRow = (t: TagHit) => (
    <Link key={t.tag} href={`/feed/tag/${encodeURIComponent(t.tag)}`} onClick={onClose} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/5">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10"><Hash className="h-5 w-5 text-gold" /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-syne text-sm font-semibold">#{t.tag}</span>
        <span className="block font-noto text-xs text-white/60">{formatCount(t.postCount)} posts</span>
      </span>
    </Link>
  );
  const sectionTitle = (title: string, more?: Tab) => (
    <div className="mb-1 mt-5 flex items-center justify-between">
      <h3 className="font-syne text-sm font-bold">{title}</h3>
      {more && <button type="button" onClick={() => setTab(more)} className="font-noto text-xs text-white/60 hover:text-white">See more</button>}
    </div>
  );
  const empty = results && !loading && !error && !(results.videos?.length || results.users?.length || results.sounds?.length || results.hashtags?.length);

  return (
    <div className={`${page ? "fixed" : "absolute"} inset-0 z-[65] overflow-y-auto bg-[#100d0b]/95 text-white backdrop-blur-2xl`} role="dialog" aria-modal="true" aria-label={ui("Search Feed")}>
      <div className="sticky top-0 z-10 bg-[#100d0b]/90 px-3 pb-2 pt-3 backdrop-blur sm:px-6">
        <form className="mx-auto flex max-w-2xl items-center gap-2" onSubmit={(e) => { e.preventDefault(); submit(input); }} role="search">
          <button type="button" onClick={onClose} aria-label={ui("Close")} className="rounded-full p-2 hover:bg-white/10"><ArrowLeft className="h-5 w-5" /></button>
          <label className="flex flex-1 items-center gap-2 rounded-xl border border-gold/30 bg-white/10 px-3 py-2 focus-within:border-gold">
            <Search className="h-4 w-4 shrink-0 text-gold" />
            <input
              ref={inputRef} autoFocus={!initialQuery} type="search" value={input} enterKeyHint="search"
              onChange={(e) => setInput(e.target.value)} onFocus={() => setFocused(true)}
              placeholder={ui("Search videos, creators, captions and #tags")}
              className="w-full bg-transparent font-noto text-sm text-white outline-none placeholder:text-white/50" data-testid="feed-search-input"
            />
            {input && <button type="button" aria-label="Clear" onClick={() => { setInput(""); setFocused(true); inputRef.current?.focus(); }}><X className="h-4 w-4 text-white/60" /></button>}
          </label>
          <button type="submit" className="px-1 font-syne text-sm font-semibold text-gold">Search</button>
        </form>
        {!showSuggestions && !showLanding && (
          <div className="mx-auto mt-2 flex max-w-2xl gap-5 overflow-x-auto border-b border-white/10 px-1" role="tablist">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                className={`shrink-0 border-b-2 pb-2 font-syne text-sm font-semibold ${tab === t.id ? "border-white text-white" : "border-transparent text-white/50"}`}>
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="mx-auto max-w-2xl px-4 pb-16 sm:px-6">
        {showSuggestions && (
          <ul className="mt-1" data-testid="feed-search-suggestions">
            {[{ text: input.trim(), kind: "query" as const }, ...suggestions.filter((s) => s.text.toLowerCase() !== input.trim().toLowerCase())].map((s) => (
              <li key={s.kind + s.text}>
                <button type="button" onClick={() => submit(s.text, s.kind === "user" ? "users" : s.kind === "sound" ? "top" : undefined)}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-white/5">
                  {s.kind === "hashtag" ? <Hash className="h-4 w-4 text-white/50" /> : s.kind === "user" ? <User className="h-4 w-4 text-white/50" /> : s.kind === "sound" ? <Music2 className="h-4 w-4 text-white/50" /> : <Search className="h-4 w-4 text-white/50" />}
                  <span className="min-w-0 flex-1 truncate font-noto text-sm">{s.text}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {!showSuggestions && showLanding && (
          <div className="mt-3">
            {recent.length > 0 && (
              <>
                <div className="flex items-center justify-between">
                  <h3 className="font-syne text-sm font-bold">Recent</h3>
                  <button type="button" onClick={() => { saveRecent([]); setRecent([]); }} className="font-noto text-xs text-white/60 hover:text-white">Clear all</button>
                </div>
                <ul className="mt-1">
                  {recent.map((r) => (
                    <li key={r}><button type="button" onClick={() => submit(r)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-white/5">
                      <Clock className="h-4 w-4 text-white/50" /><span className="truncate font-noto text-sm">{r}</span></button></li>
                  ))}
                </ul>
              </>
            )}
            {trending.length > 0 && (
              <>
                <h3 className="mt-5 font-syne text-sm font-bold">Trending searches</h3>
                <ul className="mt-1">
                  {trending.map((t, i) => (
                    <li key={t}><button type="button" onClick={() => submit(t)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-white/5">
                      <span className={`w-5 text-center font-syne text-sm font-bold ${i < 3 ? "text-clay" : "text-white/50"}`}>{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate font-noto text-sm">{t}</span>
                      {i < 3 && <TrendingUp className="h-4 w-4 text-clay" />}
                    </button></li>
                  ))}
                </ul>
              </>
            )}
            {!recent.length && !trending.length && (
              <p className="py-12 text-center font-noto text-sm text-white/60">Search for videos, sounds, songs, creators and #hashtags.</p>
            )}
          </div>
        )}

        {!showSuggestions && !showLanding && (
          <div className="pt-2">
            {loading && <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-gold" /></div>}
            {!loading && error && <p role="alert" className="py-10 text-center font-noto text-sm text-white/60">Couldn&apos;t search right now. Try again.</p>}
            {empty && <p className="py-10 text-center font-noto text-sm text-white/60">{ui("No recent posts match your search.")}</p>}
            {!loading && !error && results && tab === "top" && (
              <>
                {!!results.users?.length && <>{sectionTitle("Users", "users")}{results.users.map(userRow)}</>}
                {!!results.sounds?.length && <>{sectionTitle("Sounds", "sounds")}{results.sounds.map(soundRow)}</>}
                {!!results.hashtags?.length && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {results.hashtags.map((t) => (
                      <Link key={t.tag} href={`/feed/tag/${encodeURIComponent(t.tag)}`} onClick={onClose} className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 font-noto text-xs hover:bg-white/15">
                        <Hash className="h-3.5 w-3.5 text-gold" />{t.tag}<span className="text-white/50">· {formatCount(t.postCount)}</span>
                      </Link>
                    ))}
                  </div>
                )}
                {!!results.videos?.length && <>{sectionTitle("Videos", "videos")}{videoGrid(results.videos)}</>}
              </>
            )}
            {!loading && !error && results && tab === "videos" && results.videos && videoGrid(results.videos)}
            {!loading && !error && results && tab === "users" && results.users?.map(userRow)}
            {!loading && !error && results && tab === "sounds" && results.sounds?.map(soundRow)}
            {!loading && !error && results && tab === "hashtags" && results.hashtags?.map(tagRow)}
          </div>
        )}
      </div>

      {viewer && <CreatorPostsViewer posts={viewer.posts} startIndex={viewer.index} title={`"${query}"`} onClose={() => setViewer(null)} />}
    </div>
  );
}

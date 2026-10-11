"use client";

import { useEffect, useMemo, useState } from "react";
import { useUiText } from "@/lib/uiCopy";
import Link from "next/link";
import { ArrowUpRight, Hash, Loader2, Search, X } from "lucide-react";
import { getPosts } from "@/lib/creatorFeed";
import type { CreatorPost } from "@/types";

export default function FeedSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ui = useUiText();
  const [query, setQuery] = useState("");
  const [posts, setPosts] = useState<CreatorPost[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(false);
    // Searches the latest 200 public feed posts, including unverified authors.
    // A full-text index is needed before this can become exhaustive historical search.
    getPosts(200).then(page => {
      if (active) setPosts(page.posts);
    }).catch(() => {
      if (active) setError(true);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function key(e: KeyboardEvent) { if (e.key === "Escape") onClose(); }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, onClose]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase().replace(/^#/, "");
    if (!needle) return posts.slice(0, 8);
    return posts.filter(post =>
      post.content.toLowerCase().includes(needle) ||
      post.displayName.toLowerCase().includes(needle) ||
      (post.handle ?? "").toLowerCase().includes(needle) ||
      (post.hashtags ?? []).some(tag => tag.toLowerCase().includes(needle))
    ).slice(0, 40);
  }, [posts, query]);

  if (!open) return null;
  return (
    <div className="absolute inset-0 z-[65] overflow-y-auto bg-[#100d0b]/95 px-4 pb-10 pt-16 text-white backdrop-blur-2xl sm:px-7" role="dialog" aria-modal="true" aria-label={ui("Search Feed")}>
      <div className="mx-auto max-w-lg">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="font-cinzel text-xl text-gold">{ui("Explore Feed")}</h2>
          <button type="button" onClick={onClose} aria-label={ui("Close")} className="rounded-full bg-white/10 p-2 hover:bg-white/20"><X className="h-5 w-5"/></button>
        </div>
        <label className="flex items-center gap-2 rounded-2xl border border-gold/30 bg-white/10 p-3 focus-within:border-gold">
          <Search className="h-5 w-5 shrink-0 text-gold"/>
          <input autoFocus type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={ui("Search videos, creators, captions and #tags")} className="w-full bg-transparent font-noto text-sm text-white outline-none placeholder:text-white/50" data-testid="feed-search-input"/>
        </label>
        <p className="mt-3 font-noto text-xs text-white/50">{query.trim() ? ui("Matching recent posts") : ui("Recent posts and creators")} · Searches the latest 200 public posts</p>
        {loading && <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-gold"/></div>}
        {!loading && error && <p role="alert" className="py-10 text-sm text-white/60">Couldn&apos;t load feed search. Close and try again.</p>}
        {!loading && !error && results.length === 0 && <p className="py-10 font-noto text-sm text-white/60">{ui("No recent posts match your search.")}</p>}
        {!loading && !error && (
          <div className="mt-4 flex flex-col gap-2">
            {results.map(post => (
              <Link key={post.id} href={`/feed/${encodeURIComponent(post.id)}`} onClick={onClose}
                className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.05] p-3 transition-colors hover:border-gold/40 hover:bg-white/10">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-clay/20 font-cinzel text-gold">{post.mediaType === "video" ? "▶" : post.type === "poll" ? "◉" : "✦"}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-syne text-sm font-semibold">{post.displayName} {post.handle ? `· @${post.handle}` : ""}</span>
                  <span className="mt-0.5 block truncate font-noto text-xs text-white/60">{post.content}</span>
                </span>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-gold"/>
              </Link>
            ))}
          </div>
        )}
        {query.trim().startsWith("#") && <Link href={`/feed/tag/${encodeURIComponent(query.trim().slice(1))}`} onClick={onClose} className="mt-5 inline-flex items-center gap-2 rounded-full border border-gold/30 px-4 py-2 font-noto text-xs text-gold hover:bg-gold/10"><Hash className="h-4 w-4"/> {ui("Browse this hashtag")}</Link>}
      </div>
    </div>
  );
}

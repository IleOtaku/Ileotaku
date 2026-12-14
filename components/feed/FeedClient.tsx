"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowUp, Bot, Plus, Search, Sparkles, UsersRound } from "lucide-react";
import { isAiShort } from "@/lib/aiShorts";
import FeedSearch from "./FeedSearch";
import { useUiText } from "@/lib/uiCopy";
import TikTokFeedItem from "./TikTokFeedItem";
import NativeAdCard from "@/components/ads/NativeAdCard";
import OnboardingReplayButton from "@/components/onboarding/OnboardingReplayButton";
import PostComposer from "./PostComposer";
import FeedSoundToggle from "./FeedSoundToggle";
import ContinueWatching from "./ContinueWatching";
import YourInterests from "./YourInterests";
import { useAuth } from "@/hooks/useAuth";
import { getBlockedUsers } from "@/lib/blocking";
import { getFeedInterests, recordFeedSignal } from "@/lib/feedPreferences";
import {
  getFollowingFeed,
  getFollowingReposts,
  getForYouFeed,
  subscribeToFeed,
  subscribeToSavedPostIds,
  type FeedPage,
} from "@/lib/creatorFeed";
import { getFollowedTags } from "@/lib/tags";
import { getPublishedSeries } from "@/lib/publishedSeries";
import type { CreatorPost } from "@/types";
import type { DocumentData, QueryDocumentSnapshot } from "firebase/firestore";
import { SLIDE_WINDOW, useActiveSlide } from "@/hooks/useActiveSlide";

type FeedTab = "forYou" | "following" | "ai";
type FeedFilter = "all" | "hasSound" | "hasVideo" | "africanBeats" | "noSound";
type Cursor = QueryDocumentSnapshot<DocumentData> | null;

const PAGE_SIZE = 10;

const FEED_FILTERS: { value: FeedFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "hasVideo", label: "Video" },
  { value: "hasSound", label: "Has Sound" },
  { value: "africanBeats", label: "African Beats" },
  { value: "noSound", label: "No Sound" },
];

export default function FeedClient() {
  const { user, profile, loading: authLoading } = useAuth();
  const ui = useUiText();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<FeedTab>(() =>
    searchParams.get("tab") === "following" ? "following" : searchParams.get("tab") === "ai" ? "ai" : "forYou"
  );
  const [posts, setPosts] = useState<CreatorPost[]>([]);
  const [cursor, setCursor] = useState<Cursor>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pendingPosts, setPendingPosts] = useState<CreatorPost[]>([]);
  // Set when each first page starts loading (that effect runs before the live listener subscribes).
  const feedLoadedAtRef = useRef(0);
  const [blockedUids, setBlockedUids] = useState<Set<string>>(new Set());
  const [dismissedPostIds, setDismissedPostIds] = useState<Set<string>>(new Set());
  const [followedTags, setFollowedTags] = useState<string[]>([]);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [composerOpen, setComposerOpen] = useState(false);
  // Opened from the AI Shorts tab: a video with "Made with AI" already on.
  const [aiCompose, setAiCompose] = useState(false);
  const [initialMediaKind, setInitialMediaKind] = useState<"video" | undefined>();
  const [searchOpen, setSearchOpen] = useState(false);
  const [feedActive, setFeedActive] = useState(true);
  const [tourActive, setTourActive] = useState(false);
  const [fanArtSeries, setFanArtSeries] = useState<{ id: string; title: string } | undefined>(undefined);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>("all");
  const sentinelRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const activeSlide = useActiveSlide(scrollContainerRef, [loading, tab]);
  // Pull to refresh: drag down from the very top of the feed.
  const pullStartRef = useRef<number | null>(null);
  const [pull, setPull] = useState(0);
  const PULL_TRIGGER = 72;
  const followingIds = profile?.following ?? [];
  // Beta feedback bug: "Page reloads after each comment sent." Root cause — addFeedComment (and
  // sendDM, chapter reads, etc.) calls updateLastActive() on every action, which writes
  // lastActiveAt to the viewer's OWN user doc. loadFirstPage below was keyed on the whole
  // `profile` object (to react to the follow list changing for the "Following" tab), so that
  // unrelated write produced a new `profile` reference, which gave loadFirstPage a new identity,
  // which re-ran the effect below and wiped+refetched the entire feed from scratch after every
  // single comment. Depending on this joined, value-compared string instead of `profile` itself
  // means the callback's identity — and the refetch — now only changes when the follow list
  // actually does.
  const followingKey = followingIds.join(",");

  useEffect(() => {
    setTourActive(document.body.dataset.ileotakuTour === "open");
    const sync = (event: Event) => setTourActive((event as CustomEvent<boolean>).detail);
    window.addEventListener("ileotaku:tour-visibility", sync);
    return () => window.removeEventListener("ileotaku:tour-visibility", sync);
  }, []);

  useEffect(() => {
    if (user && searchParams.get("create") === "1") setComposerOpen(true);
  }, [user, searchParams]);

  useEffect(() => {
    setDismissedPostIds(new Set(getFeedInterests(user?.uid).hiddenPostIds));
  }, [user?.uid]);

  // Pausing on a background tab also stops attached audio and watch-time accrual.
  useEffect(() => {
    const sync = () => setFeedActive(document.visibilityState === "visible" && document.hasFocus());
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("blur", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("pagehide", sync);
    sync();
    return () => {
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("blur", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pagehide", sync);
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setBlockedUids(new Set());
      return;
    }
    getBlockedUsers(user.uid).then((uids) => setBlockedUids(new Set(uids)));
  }, [user]);

  useEffect(() => {
    if (searchParams.get("compose") !== "video" || !user) return;
    setInitialMediaKind("video"); setComposerOpen(true);
    const url = new URL(window.location.href); url.searchParams.delete("compose"); window.history.replaceState(null, "", url);
  }, [searchParams, user]);

  useEffect(() => {
    const fanArtWorkId = searchParams.get("fanart");
    if (!fanArtWorkId) return;
    getPublishedSeries(fanArtWorkId).then((series) => {
      if (series) {
        setFanArtSeries({ id: series.id, title: series.title });
        setComposerOpen(true);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    if (!user) {
      setFollowedTags([]);
      return;
    }
    getFollowedTags(user.uid).then(setFollowedTags);
  }, [user]);

  useEffect(() => {
    if (!user) {
      setSavedIds(new Set());
      return;
    }
    return subscribeToSavedPostIds(user.uid, setSavedIds);
  }, [user]);

  const visiblePosts = useMemo(() => {
    const unblocked = posts.filter((p) => !blockedUids.has(p.uid) && !dismissedPostIds.has(p.id));
    switch (feedFilter) {
      case "hasSound":
        return unblocked.filter((p) => !!p.soundId);
      case "hasVideo":
        return unblocked.filter((p) => p.mediaType === "video");
      case "africanBeats":
        return unblocked.filter((p) => p.soundCategory === "African Beats");
      case "noSound":
        return unblocked.filter((p) => !p.soundId);
      default:
        return unblocked;
    }
  }, [posts, blockedUids, dismissedPostIds, feedFilter]);

  const loadFirstPage = useCallback(
    async (activeTab: FeedTab) => {
      feedLoadedAtRef.current = Date.now();
      setLoading(true);
      setPosts([]);
      setPendingPosts([]);
      setCursor(null);
      setHasMore(true);
      try {
        let page: FeedPage;
        if (activeTab === "following") {
          // Posts by people you follow, plus what they recently reposted, newest first.
          const [own, reposts] = await Promise.all([
            getFollowingFeed(followingIds, PAGE_SIZE),
            getFollowingReposts(followingIds, user?.uid),
          ]);
          const seen = new Set(own.posts.map((p) => p.id));
          const at = (p: CreatorPost & { repostedBy?: { createdAt: string } }) => p.repostedBy?.createdAt ?? p.createdAt;
          const merged = [...own.posts, ...reposts.filter((r) => !seen.has(r.id))].sort((a, b) => (at(a) < at(b) ? 1 : -1));
          page = { ...own, posts: merged, exhausted: own.posts.length < PAGE_SIZE };
        } else {
          page = await getForYouFeed(PAGE_SIZE, null, { viewerUid: user?.uid, blockedUids: [...blockedUids], ...(activeTab === "ai" ? { feed: "ai" as const } : {}) });
        }
        setPosts(page.posts);
        setCursor(page.lastDoc);
        setHasMore(page.exhausted !== undefined ? !page.exhausted : page.posts.length >= PAGE_SIZE);
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user?.uid, followingKey, followedTags.join(",")]
  );

  useEffect(() => {
    if (authLoading) return;
    loadFirstPage(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, authLoading, loadFirstPage]);

  useEffect(() => {
    if (authLoading) return;
    const unsub = subscribeToFeed((latest) => {
      setPosts((current) => {
        const knownIds = new Set(current.map((p) => p.id));
        setPendingPosts((prevPending) => {
          const pendingIds = new Set(prevPending.map((p) => p.id));
          const fresh = latest.filter((p) => {
            if (knownIds.has(p.id) || pendingIds.has(p.id)) return false;
            // Only posts published after this feed loaded are "new"; the first snapshot is the existing feed.
            if (new Date(p.createdAt).getTime() <= feedLoadedAtRef.current) return false;
            if (blockedUids.has(p.uid)) return false;
            // Only offer what For You would certainly show: the viewer's own posts and people they follow.
            if (tab === "following") return followingIds.includes(p.uid);
            if (tab === "ai") return isAiShort(p) && (p.uid === user?.uid || followingIds.includes(p.uid));
            return p.forYouEligible !== false && (p.uid === user?.uid || followingIds.includes(p.uid));
          });
          if (fresh.length === 0) return prevPending;
          return [...fresh, ...prevPending];
        });
        return current;
      });
    }, PAGE_SIZE);
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, authLoading, followingKey, blockedUids, user?.uid]);

  function showPendingPosts() {
    setPosts((current) => {
      const knownIds = new Set(current.map((p) => p.id));
      return [...pendingPosts.filter((p) => !knownIds.has(p.id)), ...current];
    });
    setPendingPosts([]);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function loadMore() {
    if (loadingMore || !hasMore || (tab === "following" && !cursor)) return;
    setLoadingMore(true);
    try {
      let page: FeedPage;
      if (tab === "following") {
        // The next page of posts, plus reposts older than the oldest one already shown.
        const shownReposts = posts.map((p) => (p as CreatorPost & { repostedBy?: { createdAt: string } }).repostedBy?.createdAt).filter((t): t is string => !!t);
        const oldestRepost = shownReposts.sort()[0];
        const [own, reposts] = await Promise.all([
          getFollowingFeed(followingIds, PAGE_SIZE, cursor),
          oldestRepost ? getFollowingReposts(followingIds, user?.uid, oldestRepost) : Promise.resolve([]),
        ]);
        const at = (p: CreatorPost & { repostedBy?: { createdAt: string } }) => p.repostedBy?.createdAt ?? p.createdAt;
        // More pages exist while followed accounts' own posts fill a page; reposts ride along.
        page = { ...own, posts: [...own.posts, ...reposts].sort((a, b) => (at(a) < at(b) ? 1 : -1)), exhausted: own.posts.length < PAGE_SIZE };
      } else {
        page = await getForYouFeed(PAGE_SIZE, null, { viewerUid: user?.uid, blockedUids: [...blockedUids], excludeIds: posts.map((p) => p.id), ...(tab === "ai" ? { feed: "ai" as const } : {}) });
      }
      setPosts((prev) => {
        const knownIds = new Set(prev.map((p) => p.id));
        return [...prev, ...page.posts.filter((p) => !knownIds.has(p.id))];
      });
      setCursor(page.lastDoc);
      setHasMore(page.exhausted !== undefined ? !page.exhausted : page.posts.length === PAGE_SIZE);
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    const el = sentinelRef.current;
    const root = scrollContainerRef.current;
    if (!el || !root) return;
    const observer = new IntersectionObserver((entries) => entries[0]?.isIntersecting && loadMore(), {
      root,
      rootMargin: "200% 0px",
    });
    observer.observe(el);
    return () => observer.disconnect();
    // Re-arm whenever the list changes: For You pages have no cursor, so the cursor alone never changes
    // after the first page, and the sentinel only exists once the first page has rendered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, hasMore, loadingMore, tab, loading, posts.length]);

  function handleNotInterested(post: CreatorPost) {
    recordFeedSignal(user?.uid, post, "notInterested");
    setDismissedPostIds(current => new Set([...current, post.id]));
  }

  useEffect(() => {
    if (composerOpen || searchOpen || tourActive) return;
    function navigate(e: KeyboardEvent) {
      if (!["ArrowDown", "ArrowUp"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input,textarea,select,[contenteditable=true],[role=dialog]")) return;
      const root = scrollContainerRef.current;
      if (!root) return;
      const slides = Array.from(root.querySelectorAll<HTMLElement>("[data-feed-slide]"));
      if (!slides.length) return;
      const top = root.getBoundingClientRect().top;
      const current = slides.reduce((best, slide, index) => Math.abs(slide.getBoundingClientRect().top - top) <
        Math.abs(slides[best].getBoundingClientRect().top - top) ? index : best, 0);
      const next = Math.max(0, Math.min(slides.length - 1, current + (e.key === "ArrowDown" ? 1 : -1)));
      if (next === current) return;
      e.preventDefault();
      slides[next].scrollIntoView({ block: "start", behavior: "smooth" });
    }
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [composerOpen, searchOpen, tourActive, visiblePosts.length]);

  function handleDeleted(postId: string) {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
  }

  return (
    <div className="flex h-[100dvh] max-h-[100dvh] min-h-0 w-full overflow-hidden bg-[#080706] text-white">
      {/* ---------------------------- Left sidebar (desktop) ---------------------------- */}
      <aside className="hidden w-[244px] shrink-0 flex-col gap-6 overflow-y-auto border-r border-white/10 bg-[radial-gradient(ellipse_at_top_left,rgba(196,98,45,0.12),transparent_65%)] px-5 py-6 lg:flex">
        <Link href="/" className="flex items-center gap-2 font-cinzel text-lg font-bold tracking-wide text-gold transition-colors hover:text-gold2">
          <ArrowLeft className="h-4 w-4" /> ÍléOtaku
        </Link>
        <button type="button" onClick={() => setSearchOpen(true)} data-menu-action="feed-search" className="group flex items-center gap-3 rounded-2xl border border-gold/20 bg-white/[0.06] px-3.5 py-3 font-noto text-sm text-white/70 shadow-sm transition-all hover:border-gold/50 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" aria-label={ui("Search Feed")}><Search className="h-4 w-4 text-gold"/> {ui("Search Feed")}</button>
        <div data-tour="feed-tabs" className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => setTab("forYou")}
            className={`rounded-xl border px-3.5 py-3 text-left font-syne text-sm font-semibold transition-all ${tab === "forYou" ? "border-clay/30 bg-clay/15 text-ivory shadow-[inset_3px_0_0_#c4622d]" : "border-transparent text-white/55 hover:border-white/10 hover:bg-white/5 hover:text-white"}`}
          >
            {ui("For You")}
          </button>
          <button
            type="button"
            onClick={() => setTab("following")}
            className={`rounded-xl border px-3.5 py-3 text-left font-syne text-sm font-semibold transition-all ${tab === "following" ? "border-clay/30 bg-clay/15 text-ivory shadow-[inset_3px_0_0_#c4622d]" : "border-transparent text-white/55 hover:border-white/10 hover:bg-white/5 hover:text-white"}`}
          >
            {ui("Following")}
          </button>
          <button
            type="button"
            onClick={() => setTab("ai")}
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-3 text-left font-syne text-sm font-semibold transition-all ${tab === "ai" ? "border-clay/30 bg-clay/15 text-ivory shadow-[inset_3px_0_0_#c4622d]" : "border-transparent text-white/55 hover:border-white/10 hover:bg-white/5 hover:text-white"}`}
          >
            <Bot className="h-4 w-4" /> AI Shorts
          </button>
        </div>

        {tab === "ai" && <ContinueWatching uid={user?.uid} variant="sidebar" />}
        {tab === "forYou" && <YourInterests uid={user?.uid} onReset={() => loadFirstPage("forYou")} />}

        <div>
          <p className="mb-3 pl-1 font-syne text-[10px] font-bold uppercase tracking-[0.22em] text-gold/75">{ui("Filter")}</p>
          <div className="flex flex-col gap-1">
            {FEED_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setFeedFilter(f.value)}
                className={`rounded-lg px-3 py-2 text-left font-noto text-xs transition-colors ${
                  feedFilter === f.value ? "bg-white/10 font-semibold text-ivory" : "text-white/50 hover:bg-white/5 hover:text-white"
                }`}
              >
                {ui(f.label)}
              </button>
            ))}
          </div>
        </div>

        <OnboardingReplayButton />
        {user && (
          <button type="button" data-tour="feed-create" data-menu-action="feed-create" onClick={() => setComposerOpen(true)} className="btn-primary mt-auto justify-center py-3.5 text-sm shadow-[0_8px_30px_rgba(196,98,45,0.2)]">
            <Plus className="h-4 w-4" /> Create
          </button>
        )}
      </aside>

      {/* ---------------------------- Center feed column ---------------------------- */}
      <div className="relative flex min-h-0 min-w-0 flex-1 justify-center overflow-hidden bg-[radial-gradient(ellipse_at_top,rgba(196,98,45,0.10),transparent_65%)]">
        {/* Beta feedback bug: mobile had no way to leave the feed at all — the desktop-only left
            sidebar (hidden below lg) is the only place a back-to-home link exists. This mirrors
            it for mobile, top-left, always visible above the scrolling posts. */}
        <Link
          href="/"
          aria-label={ui("Back to home")}
          className="absolute left-3 top-3 z-30 flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur lg:hidden"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>

        <div className="absolute right-3 top-3 z-30 flex items-center gap-2 lg:hidden">
          <button type="button" onClick={() => setSearchOpen(true)} aria-label="Search Feed" data-menu-action="feed-search" className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur hover:bg-white/15"><Search className="h-4 w-4"/></button>
          <OnboardingReplayButton compact />
          <FeedSoundToggle />
          {/* Beta feedback bug: this used to float at bottom-right, directly overlapping
              TikTokFeedItem's own like/comment/share/save rail in that same corner ("the create
              post icon is on the other control for the feed videos on mobile"). Moved up into the
              top-right icon row, clear of every post's action rail. */}
          {user && (
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              aria-label={ui("Create post")}
              data-tour="feed-create"
              data-menu-action="feed-create"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-clay text-ivory shadow-lg"
            >
              <Plus className="h-5 w-5" />
            </button>
          )}
        </div>
        <div className="absolute right-3 top-3 z-30 hidden lg:flex">
          <FeedSoundToggle />
        </div>

        <FeedSearch open={searchOpen} onClose={() => setSearchOpen(false)} />

        {/* Mobile-only top tab row (desktop uses the left sidebar instead). */}
        <div data-tour="feed-tabs" className="absolute left-1/2 top-14 z-30 flex -translate-x-1/2 gap-1 rounded-full border border-white/15 bg-black/75 p-1 shadow-xl backdrop-blur-lg lg:hidden">
          <button
            type="button"
            onClick={() => setTab("forYou")}
            className={`whitespace-nowrap rounded-full px-3 py-1 font-syne text-xs font-semibold ${tab === "forYou" ? "bg-white text-black" : "text-white/70"}`}
          >
            {ui("For You")}
          </button>
          <button
            type="button"
            onClick={() => setTab("following")}
            className={`whitespace-nowrap rounded-full px-3 py-1 font-syne text-xs font-semibold ${tab === "following" ? "bg-white text-black" : "text-white/70"}`}
          >
            {ui("Following")}
          </button>
          <button
            type="button"
            onClick={() => setTab("ai")}
            className={`whitespace-nowrap rounded-full px-3 py-1 font-syne text-xs font-semibold ${tab === "ai" ? "bg-white text-black" : "text-white/70"}`}
          >
            AI Shorts
          </button>
        </div>
        {tab === "ai" && (
          <div className="absolute left-1/2 top-[6.25rem] z-30 -translate-x-1/2 lg:hidden">
            <ContinueWatching uid={user?.uid} variant="chip" />
          </div>
        )}

        {pendingPosts.length > 0 && (
          <button
            type="button"
            onClick={showPendingPosts}
            className="absolute top-28 z-30 flex items-center gap-2 self-center rounded-full border border-clay bg-clay px-4 py-1.5 font-noto text-xs font-semibold text-ivory shadow-lg lg:top-12"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            {pendingPosts.length === 1 ? "1 new post" : `${pendingPosts.length} new posts`}
          </button>
        )}

        {pull > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-14 z-30 flex justify-center" aria-hidden>
            <span
              className="flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 font-noto text-xs font-semibold text-white backdrop-blur"
              style={{ transform: `translateY(${Math.min(pull, PULL_TRIGGER + 20) * 0.6}px)`, opacity: Math.min(1, pull / PULL_TRIGGER) }}
            >
              <span className={`h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white ${pull >= PULL_TRIGGER ? "animate-spin" : ""}`} style={pull < PULL_TRIGGER ? { transform: `rotate(${pull * 4}deg)` } : undefined} />
              {pull >= PULL_TRIGGER ? "Release to refresh" : "Pull to refresh"}
            </span>
          </div>
        )}
        <div
          ref={scrollContainerRef}
          data-feed-scroll
          onTouchStart={(e) => { pullStartRef.current = (scrollContainerRef.current?.scrollTop ?? 1) <= 0 ? e.touches[0].clientY : null; }}
          onTouchMove={(e) => {
            if (pullStartRef.current === null) return;
            const dy = e.touches[0].clientY - pullStartRef.current;
            setPull(dy > 0 && (scrollContainerRef.current?.scrollTop ?? 1) <= 0 ? dy : 0);
          }}
          onTouchEnd={() => {
            if (pull >= PULL_TRIGGER && !loading) { navigator.vibrate?.(10); void loadFirstPage(tab); }
            pullStartRef.current = null;
            setPull(0);
          }}
          className="h-full min-h-0 w-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain md:my-0 md:h-[calc(100%-2rem)] md:max-w-[500px] md:self-center md:rounded-[28px] md:border md:border-white/10 md:shadow-[0_24px_70px_rgba(0,0,0,0.65)]"
        >
          {loading ? (
            <div className="flex h-full w-full items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
            </div>
          ) : visiblePosts.length === 0 ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center text-white">
              {feedFilter !== "all" && posts.length > 0 ? (
                <><Sparkles className="h-8 w-8 text-white/50" /><p className="font-cinzel text-lg">{ui("No matching posts")}</p><p className="font-noto text-sm text-white/60">Your current filter hides these posts.</p><button type="button" className="btn-primary" onClick={() => setFeedFilter("all")}>Clear filter</button></>
              ) : tab === "ai" ? (
                <>
                  <Bot className="h-8 w-8 text-white/50" />
                  <p className="font-cinzel text-lg">No AI shorts yet</p>
                  <p className="font-noto text-sm text-white/60">Made something with AI? Post it here. It&apos;s free to watch, and fans can send you gifts.</p>
                  {user && (
                    <button type="button" onClick={() => { setInitialMediaKind("video"); setAiCompose(true); setComposerOpen(true); }} className="btn-primary">
                      Post an AI short
                    </button>
                  )}
                </>
              ) : tab === "following" ? (
                <>
                  <UsersRound className="h-8 w-8 text-white/50" />
                  <p className="font-cinzel text-lg">{ui("Nobody here yet")}</p>
                  <p className="font-noto text-sm text-white/60">{ui("Follow creators to see their posts.")}</p>
                  <Link href="/search?tab=people&filter=creators" className="btn-primary">
                    Browse Creators
                  </Link>
                </>
              ) : (
                <>
                  <Sparkles className="h-8 w-8 text-white/50" />
                  <p className="font-cinzel text-lg">{ui("Be the first")}</p>
                  <p className="font-noto text-sm text-white/60">{ui("No posts yet — create one!")}</p>
                  {user && (
                    <button type="button" onClick={() => setComposerOpen(true)} className="btn-primary">
                      Share an Update
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              {visiblePosts.map((post, index) => (
                <div key={post.id} className="contents" data-feed-index={index}>
                  {Math.abs(index - activeSlide) <= SLIDE_WINDOW ? (
                    <TikTokFeedItem post={post} isSaved={savedIds.has(post.id)} onDeleted={handleDeleted} onNotInterested={() => handleNotInterested(post)} feedActive={feedActive && !composerOpen && !searchOpen && !tourActive} />
                  ) : (
                    // Far from the screen: an empty slide of the same size, so memory stays flat on long sessions.
                    <div aria-hidden className="relative h-full min-h-0 w-full shrink-0 snap-start snap-always bg-[#060606] md:rounded-[27px]" />
                  )}
                  {(index + 1) % 6 === 0 && <NativeAdCard location="feed" />}
                </div>
              ))}
              <div ref={sentinelRef} className="h-1" />
              {loadingMore && (
                <div className="flex h-24 items-center justify-center">
                  <div className="h-6 w-6 animate-spin rounded-full border-2 border-white/20 border-t-white" />
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <PostComposer
        open={composerOpen}
        onOpenChange={(next) => { setComposerOpen(next); if (!next) setAiCompose(false); }}
        initialFanArtSeries={fanArtSeries}
        initialMediaKind={initialMediaKind}
        initialAiGenerated={aiCompose || tab === "ai"}
        initialSoundId={searchParams.get("create") === "1" ? searchParams.get("sound") ?? undefined : undefined}
        onPosted={() => {
          setComposerOpen(false);
          loadFirstPage(tab);
        }}
      />
    </div>
  );
}

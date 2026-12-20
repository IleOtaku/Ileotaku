"use client";

import { getDownloadedProse } from "@/lib/offlineReader";
import ProseDownloadButton from "./ProseDownloadButton";
import ReadAloudButton from "./ReadAloudButton";
import { platinumActiveNow } from "@/lib/earlyAccess";
import EarlyAccessGate from "./EarlyAccessGate";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { LANGUAGE_OPTIONS } from "@/lib/i18n";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { AnimatePresence, motion } from "framer-motion";
import { BookOpen, ChevronLeft, ChevronRight, Coins, Lock, Loader2, Moon, Settings2, Sun, X } from "lucide-react";
import AdSlot from "@/components/ads/AdSlot";
import NextChapterCard from "@/components/reader/NextChapterCard";
import { isAdsFree } from "@/lib/ads";
import CommentSection from "@/components/social/CommentSection";
import { Skeleton } from "@/components/ui";
import { Avatar } from "@/components/ui/Avatar";
import { useAuth } from "@/hooks/useAuth";
import { getCoinBalances } from "@/lib/coinBalances";
import { checkAndAwardAchievements } from "@/lib/achievements";
import { recordChapterCompletion } from "@/lib/analytics";
import { bumpCommunityChallengeProgress, recordChapterForChallenge } from "@/lib/challenges";
import { recordSeriesChapterProgress } from "@/lib/seriesProgress";
import SeriesCompletedModal from "@/components/reader/SeriesCompletedModal";
import { claimStreak } from "@/lib/payments";
import { isLicensedWork } from "@/lib/chapterPricing";
import {
  getLockConfig,
  isChapterUnlocked,
  unlockChapterWithCoins,
  type LockConfig,
} from "@/lib/contentLocking";
import {
  addHistoryEntry,
  getUserProfile,
  updateHistoryReadingTime,
  updateReadingProgress,
  updateUserPrefs,
} from "@/lib/firestore";
import {
  getPublishedSeries,
  incrementChapterReads,
  incrementSeriesReads,
  subscribeToSeriesChapters,
} from "@/lib/publishedSeries";
import { clearReadingActivity, updateReadingActivity } from "@/lib/readingActivity";
import type { PublishedChapter, PublishedSeries, ReadingPreferences } from "@/types";
import { usePlatinumCredits } from "@/lib/platinumCredits";
import PlatinumCreditUnlock from "./PlatinumCreditUnlock";
import { loginHref } from "@/lib/authRedirect";
import { isWitchingHour, unlockSecret } from "@/lib/secrets";

export interface ProseReaderClientProps {
  workId: string;
  /** 1-indexed chapter number from the /read/[chapterId] route segment — falls back to the last
   * published chapter (a fresh "keep reading" open) when missing or out of range. */
  initialChapterNumber?: number;
}

type FontSize = "sm" | "md" | "lg" | "xl";
type LineSpacing = "compact" | "normal" | "relaxed";
/** "cream" is stored under the shared profile.preferences.theme field as "sepia" (the manga
 * reader's own name for the same less-contrast-than-dark idea) so the one Firestore-backed
 * preference works for both readers — see syncThemeToProfile below. */
type PageTheme = "cream" | "dark";

const FONT_SIZE_CLASS: Record<FontSize, string> = {
  sm: "text-base",
  md: "text-lg",
  lg: "text-xl",
  xl: "text-2xl",
};
const LINE_SPACING_CLASS: Record<LineSpacing, string> = {
  compact: "leading-normal",
  normal: "leading-relaxed",
  relaxed: "leading-loose",
};
/** Exact brand values per Part 3's spec — bg/ivory for dark mode, ivory/deep-charcoal (the same
 * two colors, swapped) for light mode. */
const PAGE_THEME_CLASS: Record<PageTheme, { bg: string; text: string; muted: string; card: string; border: string }> = {
  cream: { bg: "#f5ede0", text: "#0c0a07", muted: "#7a6a4f", card: "#fdf9ef", border: "#e2d5bd" },
  dark: { bg: "#0c0a07", text: "#f5ede0", muted: "#a3947e", card: "#151109", border: "#2a2218" },
};

const PREFS_KEY = "ileotaku-prose-prefs";

interface ProsePrefs {
  fontSize: FontSize;
  lineSpacing: LineSpacing;
  theme: PageTheme;
}

const DEFAULT_PROSE_PREFS: ProsePrefs = { fontSize: "md", lineSpacing: "normal", theme: "cream" };

function loadProsePrefs(): ProsePrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? { ...DEFAULT_PROSE_PREFS, ...JSON.parse(raw) } : DEFAULT_PROSE_PREFS;
  } catch {
    return DEFAULT_PROSE_PREFS;
  }
}

/** Parses a chapter's plain-text content into paragraphs (split on a blank line, matching how
 * AddProseChapterModal's paragraph-break toolbar button inserts breaks), each rendered with its
 * double-asterisk (bold) and single-asterisk (italic) markers turned into real strong/em tags. */
function renderParagraph(
  text: string,
  key: number,
  ref?: (el: HTMLParagraphElement | null) => void
) {
  const isHeading = text.startsWith("## ");
  const isSceneBreak = text.trim() === "---";
  const tokens = (isHeading ? text.slice(3) : text).split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).filter((t) => t.length > 0);
  return (
    <p key={key} ref={ref} className={isHeading ? "mb-6 mt-8 font-cinzel text-xl font-semibold" : isSceneBreak ? "my-9 text-center font-cinzel tracking-[0.45em]" : "mb-5"}>
      {isSceneBreak ? "✦ ✦ ✦" : tokens.map((token, i) => {
        if (token.startsWith("**") && token.endsWith("**")) {
          return <strong key={i}>{token.slice(2, -2)}</strong>;
        }
        if (token.startsWith("*") && token.endsWith("*")) {
          return <em key={i}>{token.slice(1, -1)}</em>;
        }
        return <span key={i}>{token}</span>;
      })}
    </p>
  );
}

/**
 * Prose (Wattpad-style) chapter reader — a dedicated, text-only counterpart to app/reader's
 * image-page viewer, since a prose work's chapters carry `content` instead of `images` (see
 * types/index.ts's PublishedChapter). Locking reuses the exact same lib/contentLocking.ts
 * machinery the manga reader's ImportedContentGate does (a chapter's own author-set coinPrice,
 * Platinum bypass), just rendered as an inline text-blur gate instead of an image backdrop.
 */
export default function ProseReaderClient({ workId, initialChapterNumber }: ProseReaderClientProps) {
  const router = useRouter();
  const { user, profile } = useAuth();
  const tReader = useTranslations("reader");
  const tCatalog = useTranslations("catalog");

  const [series, setSeries] = useState<PublishedSeries | null>(null);
  const [chapters, setChapters] = useState<PublishedChapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [chapterIndexError, setChapterIndexError] = useState<string | null>(null);
  const [chapterIndexRetry, setChapterIndexRetry] = useState(0);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [prefs, setPrefs] = useState<ProsePrefs>(DEFAULT_PROSE_PREFS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showClassicInterlude, setShowClassicInterlude] = useState(false);
  const [chapterBody, setChapterBody] = useState("");
  const [bodyLoading, setBodyLoading] = useState(false);
  const [bodyError, setBodyError] = useState(false);
  const [completedSeries, setCompletedSeries] = useState<{ title: string; chapterCount: number; authorId?: string } | null>(null);
  // Finishing the last chapter is recorded when it opens, but the "all caught up" card waits until
  // the reader has actually reached the end of it.
  const [pendingCompletion, setPendingCompletion] = useState<{ chapterId: string; title: string; chapterCount: number; authorId?: string } | null>(null);

  const [gate, setGate] = useState<{ status: "checking" | "open" | "locked" | "early"; config?: LockConfig }>({
    status: "checking",
  });
  const [balance, setBalance] = useState(0);
  const [unlocking, setUnlocking] = useState(false);

  const contentRef = useRef<HTMLDivElement>(null);
  const paragraphRefs = useRef<(HTMLParagraphElement | null)[]>([]);
  const furthestParagraphRef = useRef(0);
  const initializedFromUrl = useRef(false);
  const recordedRef = useRef<Set<string>>(new Set());
  const countedReadsRef = useRef<Set<string>>(new Set());
  const trackedCompletions = useRef<Set<string>>(new Set());
  const historyTrackingRef = useRef<{ id: string; startedAt: number } | null>(null);
  const themeSyncedFromProfile = useRef(false);

  useEffect(() => {
    setPrefs(loadProsePrefs());
  }, []);

  // Once, when the profile first loads, adopt its saved reader theme (dark stays dark; anything
  // else — sepia included, the manga reader's own "less contrast than dark" theme — maps to this
  // reader's "cream") so a preference set from either reader carries over to the other.
  useEffect(() => {
    if (themeSyncedFromProfile.current || !profile?.preferences?.theme) return;
    themeSyncedFromProfile.current = true;
    const mapped: PageTheme = profile.preferences.theme === "dark" ? "dark" : "cream";
    setPrefs((prev) => ({ ...prev, theme: mapped }));
  }, [profile?.preferences?.theme]);

  function updatePrefs(next: Partial<ProsePrefs>) {
    setPrefs((prev) => {
      const merged = { ...prev, ...next };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
      } catch {
        // Non-fatal — the picked prefs still apply for the rest of this session.
      }
      return merged;
    });
  }

  async function handleThemeChange(next: PageTheme) {
    updatePrefs({ theme: next });
    if (!user) return;
    const DEFAULT_PREFS: ReadingPreferences = {
      mode: "scroll",
      theme: "dark",
      autoload: true,
      showProgressBar: true,
    };
    try {
      await updateUserPrefs(user.uid, {
        preferences: { ...(profile?.preferences ?? DEFAULT_PREFS), theme: next === "cream" ? "sepia" : "dark" },
      });
    } catch {
      // Non-fatal — the picked theme still applies for the rest of this session even if the
      // save fails; it just won't have persisted for next time.
    }
  }

  // ---- Load the series once, and subscribe to its (published-only) chapters in real time so a
  // chapter the creator edits, turns to Draft, or deletes from the Manage Chapters panel updates
  // this reader immediately, with no refresh needed. ----
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setChapterIndexError(null);
    getPublishedSeries(workId).then((s) => {
      if (!cancelled) setSeries(s);
    });
    const unsub = subscribeToSeriesChapters(workId, (c) => {
      if (cancelled) return;
      setChapters(c);
      if (c.length > 0 && !initializedFromUrl.current) {
        initializedFromUrl.current = true;
        const wanted = c.findIndex(chapter => chapter.chapterNumber === initialChapterNumber);
        setChapterIndex(wanted >= 0 ? wanted : 0);
      }
      setLoading(false);
      setChapterIndexError(null);
    }, {
      onError: (error) => {
        if (cancelled) return;
        setLoading(false);
        setChapterIndexError(error.message);
      },
    });
    return () => {
      cancelled = true;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workId, chapterIndexRetry]);

  const currentChapter = chapters[chapterIndex];
  const isFirstChapter = chapterIndex === 0;
  const isLastChapter = chapterIndex >= chapters.length - 1;
  const paragraphs = useMemo(
    () => chapterBody.split(/\n{2,}/).filter((p) => p.trim()),
    [chapterBody]
  );

  useEffect(() => {
    setBalance(getCoinBalances(profile).purchased);
  }, [profile?.coins, profile?.paidCoins, profile?.bonusCoins]);

  // ---- Chapter lock check — mirrors ImportedContentGate exactly, minus the ad path (creator
  // content is never ad-gated, only coin-gated by its own author). ----
  useEffect(() => {
    if (!currentChapter) return;
    let cancelled = false;
    setGate({ status: "checking" });
    (async () => {
      const config = await getLockConfig(workId, currentChapter.chapterNumber - 1, "creator", profile, currentChapter.coinPrice, currentChapter.earlyAccessUntil);
      if (cancelled) return;
      if (config.reason === "early") {
        setGate({ status: "early", config });
        return;
      }
      if (!config.locked) {
        setGate({ status: "open" });
        return;
      }
      const unlockKey = `creator:${workId}:${currentChapter.id}`;
      if (profile?.uid) {
        const already = await isChapterUnlocked(profile.uid, unlockKey);
        if (cancelled) return;
        if (already) {
          setGate({ status: "open" });
          return;
        }
      }
      setGate({ status: "locked", config });
    })();
    return () => {
      cancelled = true;
    };
  }, [workId, chapterIndex, currentChapter, profile]);

  // Full prose text is never in the public chapter index. The API only sends it
  // after a fresh paid-access check. Clear the previous chapter immediately.
  useEffect(() => {
    let active = true;
    setChapterBody("");
    setBodyError(false);
    if (!currentChapter || gate.status !== "open") return;
    setBodyLoading(true);
    (async () => {
      try {
        // Downloaded for offline reading (Platinum): read it from this device.
        const local = await getDownloadedProse(currentChapter.id);
        if (local !== null) {
          if (active) setChapterBody(local);
          return;
        }
        const token = await user?.getIdToken();
        const response = await fetch(
          `/api/chapters/content?workId=${encodeURIComponent(workId)}&chapterId=${encodeURIComponent(currentChapter.id)}`,
          { cache: "no-store", headers: token ? { Authorization: `Bearer ${token}` } : {} },
        );
        if (!response.ok) throw new Error("Chapter access denied");
        const data = await response.json() as { content: string };
        if (active) setChapterBody(data.content ?? "");
      } catch {
        if (active) setBodyError(true);
      } finally {
        if (active) setBodyLoading(false);
      }
    })();
    return () => { active = false; };
  }, [workId, currentChapter?.id, gate.status, user]);

  const coinPrice = gate.config?.coinPrice ?? 0;
  const { credits: platinumCredits, refresh: refreshCredits } = usePlatinumCredits(profile);

  async function handleUnlock(method: "coins" | "credits" = "coins") {
    if (!profile?.uid || !currentChapter || !gate.config) return;
    setUnlocking(true);
    try {
      const unlockKey = `creator:${workId}:${currentChapter.id}`;
      const result = await unlockChapterWithCoins(profile.uid, workId, unlockKey, gate.config.coinPrice ?? 0, method);
      if (result.success) {
        setBalance(result.purchasedBalance ?? balance);
        if (method === "credits") {
          refreshCredits();
          toast.success(`Unlocked with ${result.creditsUsed ?? coinPrice} Platinum credits · ${result.creditsLeft ?? ""} left`);
        }
        setGate({ status: "open" });
      } else {
        toast.error(result.message ?? "Couldn't unlock this chapter.");
      }
    } finally {
      setUnlocking(false);
    }
  }

  // ---- Scroll progress + paragraph-level bookmark tracking ----
  useEffect(() => {
    furthestParagraphRef.current = 0;
    function handleScroll() {
      const el = contentRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const total = rect.height - window.innerHeight;
      const scrolled = total > 0 ? Math.min(100, Math.max(0, Math.round((-rect.top / total) * 100))) : 0;
      setProgress(scrolled);

      paragraphRefs.current.forEach((p, i) => {
        if (!p) return;
        if (p.getBoundingClientRect().top < window.innerHeight * 0.6) {
          furthestParagraphRef.current = Math.max(furthestParagraphRef.current, i);
        }
      });
    }
    window.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener("scroll", handleScroll);
  }, [chapterIndex, gate.status]);

  // ---- Missing Features sprint, Part 3: chapter completion tracking (mirrors ReaderClient's
  // manga-format copy of this same effect) ----
  useEffect(() => {
    if (!user || progress < 90 || !currentChapter) return;
    const key = `${workId}:${currentChapter.id}:${user.uid}`;
    if (trackedCompletions.current.has(key)) return;
    trackedCompletions.current.add(key);
    recordChapterCompletion(workId, currentChapter.id, user.uid);
  }, [user, progress, workId, currentChapter]);

  useEffect(() => {
    if (!pendingCompletion || pendingCompletion.chapterId !== currentChapter?.id) return;
    const el = contentRef.current;
    const fitsOnScreen = !!el && el.getBoundingClientRect().height <= window.innerHeight;
    if (progress < 90 && !fitsOnScreen) return;
    const timer = window.setTimeout(() => {
      const { chapterId: _chapterId, ...done } = pendingCompletion;
      setCompletedSeries(done);
      setPendingCompletion(null);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [pendingCompletion, progress, currentChapter?.id]);

  // ---- Record a read + history + bookmark once the chapter is actually open ----
  useEffect(() => {
    if (!series || !currentChapter || gate.status !== "open") return;
    const readKey = `${workId}:${currentChapter.id}`;
    if (!countedReadsRef.current.has(readKey)) {
      countedReadsRef.current.add(readKey);
      // Reading is public, so count the open even when the reader is signed out.
      incrementSeriesReads(workId);
      incrementChapterReads(workId, currentChapter.id);
    }
    if (!user) return;
    const progressKey = `${workId}:${currentChapter.id}:${user.uid}`;
    if (recordedRef.current.has(progressKey)) return;
    recordedRef.current.add(progressKey);

    const uid = user.uid;
    (async () => {
      try {
        const freshProfile = await getUserProfile(uid);
        const chaptersRead = (freshProfile?.chaptersRead ?? 0) + 1;
        await updateUserPrefs(uid, { chaptersRead });
        recordChapterForChallenge(uid).catch(() => {});
        bumpCommunityChallengeProgress(uid, freshProfile?.displayName ?? "Reader").catch(() => {});
        if (isWitchingHour()) void unlockSecret("night-owl");
        const historyId = await addHistoryEntry(uid, {
          mangaId: workId,
          title: series.title,
          coverURL: series.coverImage,
          chapterLabel: currentChapter.title || `Chapter ${currentChapter.chapterNumber}`,
        });
        historyTrackingRef.current = { id: historyId, startedAt: Date.now() };
        if (freshProfile?.showReadingActivity !== false) {
          updateReadingActivity(
            uid,
            workId,
            series.title,
            currentChapter.id,
            currentChapter.title || `Chapter ${currentChapter.chapterNumber}`,
            series.coverImage
          );
        }
        if (freshProfile) await checkAndAwardAchievements(uid, { ...freshProfile, chaptersRead });
        // Beta feedback: "Fix the streak thing" — see ReaderClient's matching comment. Prose
        // chapters should extend the streak exactly like manga chapters do.
        await claimStreak(user).catch(() => {});

        // Missing Features sprint, Part 12 — per-series completion (see ReaderClient's matching
        // comment for why chapterIndex+1 is used as the furthest-chapter proxy).
        if (chapters.length > 0) {
          const { justCompleted } = await recordSeriesChapterProgress(uid, workId, chapterIndex + 1, chapters.length);
          if (justCompleted) {
            setPendingCompletion({ chapterId: currentChapter.id, title: series.title, chapterCount: chapters.length, authorId: series.authorId });
          }
        }
      } catch {
        // Non-fatal — reading still works even if progress/achievement tracking fails.
      }
    })();
  }, [user, series, currentChapter, gate.status, workId, chapterIndex, chapters.length]);

  // Saves the furthest-read paragraph as this work's bookmark whenever the chapter changes or
  // the reader leaves — mirrors ReaderClient's history-time back-fill-on-leave pattern.
  useEffect(() => {
    return () => {
      if (!user || !currentChapter) return;
      const tracking = historyTrackingRef.current;
      if (tracking) {
        const minutes = Math.round((Date.now() - tracking.startedAt) / 60_000);
        if (minutes > 0) updateHistoryReadingTime(user.uid, tracking.id, minutes);
      }
      updateReadingProgress(user.uid, workId, {
        title: series?.title ?? "",
        coverURL: series?.coverImage ?? "",
        chapterIndex,
        chapterLabel: currentChapter.title || `Chapter ${currentChapter.chapterNumber}`,
        totalChapters: chapters.length,
        progress: chapters.length > 0 ? (chapterIndex + 1) / chapters.length : 0,
        updatedAt: new Date().toISOString(),
        paragraphIndex: furthestParagraphRef.current,
      }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterIndex, user, workId]);

  useEffect(() => {
    return () => {
      if (user) clearReadingActivity(user.uid);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const goToChapter = useCallback(
    (index: number) => {
      setChapterIndex(index);
      setShowClassicInterlude(false);
      paragraphRefs.current = [];
      window.scrollTo({ top: 0 });
      router.replace(`/story/${workId}/read/${chapters[index]?.chapterNumber ?? index + 1}`, { scroll: false });
    },
    [chapters, router, workId]
  );

  /** Never loops back into this same reader: real browser history goes back a real step when
   * there is any; a story opened directly (a shared link, a new tab) has no "back" to go to, so
   * this falls through to the series' own base URL instead of leaving the reader stranded. */
  function handleBack() {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push(`/story/${workId}`);
    }
  }

  const palette = PAGE_THEME_CLASS[prefs.theme];

  if (loading) {
    return (
      <div className="min-h-screen bg-bg2 p-6">
        <Skeleton className="mx-auto h-8 w-2/3 max-w-xl" />
        <Skeleton className="mx-auto mt-6 h-96 w-full max-w-2xl" />
      </div>
    );
  }

  if (chapterIndexError && chapters.length === 0) {
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg p-6 text-center text-text">
        <BookOpen className="h-10 w-10 text-clay" />
        <h1 className="font-cinzel text-xl">{tReader("couldNotLoad")}</h1>
        <p className="max-w-lg font-noto text-sm text-muted">{chapterIndexError}</p>
        <button type="button" className="btn-primary" onClick={() => setChapterIndexRetry((n) => n + 1)}>{tReader("retry")}</button>
        <Link href={`/story/${workId}`} className="font-noto text-sm text-clay2 hover:underline">Back to story</Link>
      </div>
    );
  }

  if (!series || !currentChapter) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg p-6 text-center text-text">
        <span className="text-4xl">📖</span>
        <h1 className="font-cinzel text-xl">This story couldn&apos;t be found</h1>
        <Link href="/reader" className="btn-primary">
          Back to Browse
        </Link>
      </div>
    );
  }

  const chapterLabel = currentChapter.title || `${tReader("chapter")} ${currentChapter.chapterNumber}`;
  const percentComplete = chapters.length > 0 ? Math.round(((chapterIndex + 1) / chapters.length) * 100) : 0;

  return (
    <div className="min-h-screen" style={{ backgroundColor: palette.bg, color: palette.text }}>
      <div className="kente-bar" />
      <p className="mx-auto max-w-2xl px-4 pt-2 font-noto text-xs text-muted" title={tReader("languageNotice")}>
        {tReader("original")}: {LANGUAGE_OPTIONS.find(l => l.value === (series.language ?? "").toLowerCase())?.label ?? series.language ?? "English"}
        <span className="ml-2 opacity-75">· {tCatalog("originalText")}</span>
      </p>

      {/* Beta feedback: "bring back the side banner ads for free users in prose... they should
          just be on the sides, not imposing." Fixed, narrow, large-screens-only rails — AdSlot
          itself already renders nothing at all for Platinum readers or while auth is loading. */}
      <div className="pointer-events-none fixed inset-y-0 left-0 z-0 hidden w-40 items-center justify-center xl:flex">
        <AdSlot placement="profile-sidebar" genres={series.genres} className="pointer-events-auto max-h-[600px] w-36" />
      </div>
      <div className="pointer-events-none fixed inset-y-0 right-0 z-0 hidden w-40 items-center justify-center xl:flex">
        <AdSlot placement="profile-sidebar" genres={series.genres} className="pointer-events-auto max-h-[600px] w-36" />
      </div>

      <div className="fixed inset-x-0 top-1 z-20 h-1 bg-black/10">
        <div className="h-full bg-clay transition-[width] duration-150" style={{ width: `${progress}%` }} />
      </div>

      {/* Toolbar chrome always matches the manga reader's own dark bg2/clay look, regardless of
          the cream/dark reading-surface theme picked below. */}
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-bg4 bg-bg2 px-4 py-3 backdrop-blur">
        <button type="button" onClick={handleBack} className="shrink-0 text-text hover:text-gold" aria-label="Back">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-syne text-sm font-semibold text-text">{series.title}</p>
          <p className="truncate font-noto text-xs text-muted">
            {tReader("chapterOf", { number: chapterIndex + 1, total: chapters.length })} · {tReader("complete", { percent: percentComplete })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => handleThemeChange(prefs.theme === "dark" ? "cream" : "dark")}
          aria-label={prefs.theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          data-menu-action="reader-theme"
          data-menu-label={prefs.theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          className="shrink-0 rounded-full p-2 text-text hover:bg-bg3 hover:text-clay2"
        >
          {prefs.theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </button>
        {currentChapter && chapterBody && gate.status === "open" && (
          <ProseDownloadButton
            workId={workId}
            chapterId={currentChapter.id}
            text={chapterBody}
            meta={{
              mangaTitle: series?.title ?? "",
              coverURL: series?.coverImage ?? "",
              chapterLabel: currentChapter.title?.trim() || `Chapter ${currentChapter.chapterNumber}`,
            }}
          />
        )}
        {currentChapter && chapterBody && gate.status === "open" && (
          <ReadAloudButton
            paragraphs={paragraphs}
            paragraphRefs={paragraphRefs}
            member={platinumActiveNow(profile)}
            chapterKey={currentChapter.id}
          />
        )}
        <button
          type="button"
          onClick={() => setSettingsOpen((o) => !o)}
          aria-label={tReader("settings")}
          data-menu-action="reader-settings"
          className="shrink-0 rounded-full p-2 text-text hover:bg-bg3 hover:text-clay2"
        >
          {settingsOpen ? <X className="h-5 w-5" /> : <Settings2 className="h-5 w-5" />}
        </button>
      </header>

      {settingsOpen && (
        <div className="border-b border-bg4 bg-bg2 px-4 py-4">
          <div className="mx-auto flex max-w-2xl flex-col gap-4">
            <div>
              <p className="mb-1.5 font-syne text-xs font-semibold uppercase tracking-wide text-muted">{tReader("fontSize")}</p>
              <div className="flex gap-2">
                {(["sm", "md", "lg", "xl"] as FontSize[]).map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => updatePrefs({ fontSize: size })}
                    className={`rounded-full border px-3 py-1 font-noto text-xs ${
                      prefs.fontSize === size ? "border-clay bg-clay text-ivory" : "border-muted2 text-muted"
                    }`}
                  >
                    {size === "sm" ? "Small" : size === "md" ? "Medium" : size === "lg" ? "Large" : "XL"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1.5 font-syne text-xs font-semibold uppercase tracking-wide text-muted">{tReader("lineSpacing")}</p>
              <div className="flex gap-2">
                {(["compact", "normal", "relaxed"] as LineSpacing[]).map((spacing) => (
                  <button
                    key={spacing}
                    type="button"
                    onClick={() => updatePrefs({ lineSpacing: spacing })}
                    className={`rounded-full border px-3 py-1 font-noto text-xs capitalize ${
                      prefs.lineSpacing === spacing ? "border-clay bg-clay text-ivory" : "border-muted2 text-muted"
                    }`}
                  >
                    {spacing}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1.5 font-syne text-xs font-semibold uppercase tracking-wide text-muted">{tReader("readingTheme")}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleThemeChange("cream")}
                  className={`rounded-full border px-3 py-1 font-noto text-xs ${
                    prefs.theme === "cream" ? "border-clay bg-clay text-ivory" : "border-muted2 text-muted"
                  }`}
                >
                  Light
                </button>
                <button
                  type="button"
                  onClick={() => handleThemeChange("dark")}
                  className={`rounded-full border px-3 py-1 font-noto text-xs ${
                    prefs.theme === "dark" ? "border-clay bg-clay text-ivory" : "border-muted2 text-muted"
                  }`}
                >
                  Dark
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-2xl px-6 py-10">
        <AnimatePresence mode="wait">
          <motion.div
            key={currentChapter.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
          >
            <div className="mb-6 flex items-center gap-3">
              <Avatar uid={series.authorId} photoURL={series.authorPhotoURL} displayName={series.authorName} size={36} />
              <div className="min-w-0">
                <p className="truncate font-syne text-sm font-semibold">{series.authorName}</p>
                <p className="font-noto text-xs" style={{ color: palette.muted }}>
                  ~{currentChapter.estimatedReadTime ?? 1} min read · {(currentChapter.wordCount ?? 0).toLocaleString()} words
                </p>
              </div>
            </div>

            <h1 className="mb-6 font-cinzel text-2xl text-gold sm:text-3xl">{chapterLabel}</h1>

            {gate.status === "checking" ? (
              <div className="flex flex-col items-center gap-3 py-24">
                <Loader2 className="h-6 w-6 animate-spin" />
                <p className="font-noto text-sm" style={{ color: palette.muted }}>
                  Checking chapter access...
                </p>
              </div>
            ) : gate.status === "early" ? (
              <EarlyAccessGate chapterLabel={currentChapter?.title?.trim() || `Chapter ${currentChapter?.chapterNumber ?? ""}`} until={gate.config?.earlyAccessUntil ?? 0} />
            ) : gate.status === "locked" ? (
              <div
                className="mx-auto flex max-w-sm flex-col items-center gap-4 rounded-2xl border p-6 text-center"
                style={{ borderColor: palette.border, backgroundColor: palette.card }}
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gold/15 text-gold">
                  <Lock className="h-5 w-5" />
                </span>
                <p className="font-noto text-sm" style={{ color: palette.muted }}>
                  Unlock this chapter for {coinPrice} coins. Every coin is bought with real money{isLicensedWork(series) ? ", and it keeps the ÍléOtaku library growing." : `, and most of it goes to ${series.authorName || "the creator"}.`}
                </p>
                {profile?.uid && (
                  <PlatinumCreditUnlock price={coinPrice} credits={platinumCredits} busy={unlocking} onUnlock={() => void handleUnlock("credits")} />
                )}
                {!profile?.uid ? (
                  <Link href={loginHref(`/story/${workId}/read/${currentChapter.chapterNumber}`)} className="btn-primary w-full justify-center">
                    Sign in to unlock
                  </Link>
                ) : balance < coinPrice && platinumCredits && platinumCredits.left >= coinPrice ? null : balance < coinPrice ? (
                  <div className="flex w-full flex-col items-center gap-2 rounded-xl border border-clay/40 bg-clay/10 p-3">
                    <p className="flex items-center gap-1.5 font-noto text-xs" style={{ color: palette.muted }}>
                      <Coins className="h-3.5 w-3.5 text-gold" /> You have {balance} coins
                    </p>
                    <p className="font-noto text-xs font-semibold text-clay2">You need {coinPrice - balance} more coins for this chapter.</p>
                    <Link href="/pricing#coins" className="btn-gold w-full justify-center text-sm">Get coins</Link>
                  </div>
                ) : (
                  <>
                    <p className="flex items-center gap-1.5 font-noto text-xs" style={{ color: palette.muted }}>
                      <Coins className="h-3.5 w-3.5 text-gold" /> You have {balance} coins
                    </p>
                    <button type="button" onClick={() => void handleUnlock("coins")} disabled={unlocking} className={platinumCredits && platinumCredits.left >= coinPrice ? "btn-ghost w-full" : "btn-primary w-full"}>
                      {unlocking ? <Loader2 className="h-4 w-4 animate-spin" /> : tReader("unlock", { price: coinPrice })}
                    </button>
                  </>
                )}
                {!platinumCredits && (
                  <Link href="/pricing" className="font-noto text-xs font-semibold underline-offset-2 hover:underline" style={{ color: palette.text }}>
                    {tReader("goPlatinum")} 💎
                  </Link>
                )}
              </div>
            ) : bodyLoading ? (
              <div className="flex items-center justify-center gap-2 py-20"><Loader2 className="h-5 w-5 animate-spin" /> {tReader("loading")}</div>
            ) : bodyError ? (
              <p className="py-20 text-center font-noto text-sm">{tReader("couldNotLoad")}</p>
            ) : (
              <div
                ref={contentRef}
                className={`font-serif ${FONT_SIZE_CLASS[prefs.fontSize]} ${LINE_SPACING_CLASS[prefs.lineSpacing]} text-justify`}
              >
                {paragraphs.map((p, i) => renderParagraph(p, i, (el) => { paragraphRefs.current[i] = el; }))}
              </div>
            )}
          </motion.div>
        </AnimatePresence>

        <div className="mt-10 flex items-center justify-between gap-3 border-t pt-6" style={{ borderColor: palette.border }}>
          <button
            type="button"
            onClick={() => !isFirstChapter && goToChapter(chapterIndex - 1)}
            disabled={isFirstChapter}
            data-menu-action="reader-prev"
            className="inline-flex items-center justify-center gap-2 rounded-full border-2 border-clay px-5 py-2.5 font-syne font-semibold text-clay2 transition-colors hover:bg-clay/10 disabled:opacity-40 disabled:pointer-events-none"
          >
            <ChevronLeft className="h-4 w-4" /> {tReader("previous")}
          </button>
          <button
            type="button"
            onClick={() => {
              if (isLastChapter) return;
              if (series.isClassic && !isAdsFree(profile)) {
                setShowClassicInterlude(true);
              } else {
                goToChapter(chapterIndex + 1);
              }
            }}
            disabled={isLastChapter}
            data-menu-action="reader-next"
            className="btn-primary disabled:opacity-40"
          >
            Next Chapter <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {showClassicInterlude && series.isClassic && !isLastChapter && (
          <div className="relative mt-4 h-56">
            <NextChapterCard genres={series.genres} onNext={() => goToChapter(chapterIndex + 1)} />
          </div>
        )}

        {gate.status === "open" && (
          <div className="mt-10 border-t pt-6" style={{ borderColor: palette.border }}>
            <CommentSection mangaId={workId} chapterId={currentChapter.id} chapterLabel={`Chapter ${currentChapter.chapterNumber}`} />
          </div>
        )}
      </main>

      {completedSeries && (
        <SeriesCompletedModal
          open
          onClose={() => setCompletedSeries(null)}
          seriesTitle={completedSeries.title}
          chapterCount={completedSeries.chapterCount}
          workId={workId}
          authorId={completedSeries.authorId}
          alreadyFollowingAuthor={!!completedSeries.authorId && (profile?.following ?? []).includes(completedSeries.authorId)}
        />
      )}
    </div>
  );
}

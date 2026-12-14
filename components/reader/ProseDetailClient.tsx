"use client";

import { inEarlyAccess } from "@/lib/earlyAccess";
import { useEffect, useState } from "react";
import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { BookOpen, Lock, Rocket, Sparkles, Star } from "lucide-react";
import AddToLibraryButton from "@/components/manga/AddToLibraryButton";
import PublishedWorkCard from "@/components/creator/PublishedWorkCard";
import LiveStatsStrip from "@/components/manga/LiveStatsStrip";
import TipCreatorButton from "@/components/monetisation/TipCreatorButton";
import ProfileGiftButton from "@/components/gifts/ProfileGiftButton";
import FollowButton from "@/components/social/FollowButton";
import RatingWidget from "@/components/social/RatingWidget";
import ReportButton from "@/components/social/ReportButton";
import SeriesCommentsSection from "@/components/social/SeriesCommentsSection";
import SeriesFanArtTab from "@/components/social/SeriesFanArtTab";
import SeriesScheduleSection from "@/components/social/SeriesScheduleSection";
import SeriesTrailerPlayer from "@/components/social/SeriesTrailerPlayer";
import { Skeleton } from "@/components/ui";
import { Avatar } from "@/components/ui/Avatar";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import { isAdultReader } from "@/lib/ageGate";
import { useAuth } from "@/hooks/useAuth";
import { getOptimizedImageUrl } from "@/lib/cloudinary";
import { subscribeToRatings } from "@/lib/firestore";
import { chapterPrice, FREE_CREATOR_CHAPTERS } from "@/lib/chapterPricing";
import {
  chapterPricer,
  getPublishedSeries,
  listCreatorProseWorks,
  subscribeToSeriesChapters,
} from "@/lib/publishedSeries";
import type { PublishedChapter, PublishedSeries } from "@/types";
import ExpandableText from "@/components/ui/ExpandableText";

export interface ProseDetailClientProps {
  workId: string;
}

/** Star-and-average row, live — same pattern as MangaDetailClient's own HeaderRatingRow. */
function HeaderRatingRow({ seriesId }: { seriesId: string }) {
  const [average, setAverage] = useState(0);
  const [count, setCount] = useState(0);

  useEffect(() => {
    return subscribeToRatings(seriesId, (ratings) => {
      setCount(ratings.length);
      setAverage(ratings.length > 0 ? ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length : 0);
    });
  }, [seriesId]);

  return (
    <div className="mt-3 flex items-center gap-1.5">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star key={i} className={`h-4 w-4 ${i < Math.round(average) ? "fill-gold text-gold" : "fill-bg4 text-bg4"}`} />
      ))}
      <span className="font-noto text-sm text-muted">
        {count > 0 ? `${average.toFixed(1)} (${count.toLocaleString()})` : "No ratings yet"}
      </span>
    </div>
  );
}

function ChapterRow({ workId, chapter, price }: { workId: string; chapter: PublishedChapter; price: number }) {
  const locked = price > 0;
  return (
    <Link
      href={`/story/${workId}/read/${chapter.chapterNumber}`}
      className="flex items-center justify-between gap-3 rounded-xl border border-bg4 bg-bg2 px-4 py-3 transition-colors hover:border-clay"
    >
      <div className="min-w-0">
        <p className="truncate font-syne text-sm font-semibold text-text">
          Chapter {chapter.chapterNumber}
          {chapter.title ? ` — ${chapter.title}` : ""}
        </p>
        <p className="mt-0.5 font-noto text-xs text-muted">
          {(chapter.wordCount ?? 0).toLocaleString()} words ·{" "}
          {new Date(chapter.publishedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
        </p>
      </div>
      {inEarlyAccess(chapter) ? (
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-plat/15 px-2.5 py-1 font-noto text-xs font-semibold text-plat">
          <Rocket className="h-3 w-3" /> Platinum early
        </span>
      ) : locked ? (
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-clay/15 px-2.5 py-1 font-noto text-xs font-semibold text-clay2">
          <Lock className="h-3 w-3" /> {price} 🪙
        </span>
      ) : (
        <span className="shrink-0 rounded-full bg-green/15 px-2.5 py-1 font-noto text-xs font-semibold text-green2">Free</span>
      )}
    </Link>
  );
}

/** Missing Features sprint, Part 13 — "Fan Art (N)" tab alongside Comments. */
function DiscussionSection({ workId, authorId, chapters }: { workId: string; authorId: string; chapters: PublishedChapter[] }) {
  const [tab, setTab] = useState<"comments" | "fanart">("comments");
  return (
    <div>
      <div className="mb-4 flex gap-1 rounded-full border border-muted2 bg-bg3 p-1">
        <button
          type="button"
          onClick={() => setTab("comments")}
          className={`min-h-[40px] flex-1 rounded-full px-3.5 font-syne text-xs font-semibold ${tab === "comments" ? "bg-clay text-ivory" : "text-muted"}`}
        >
          Comments
        </button>
        <button
          type="button"
          onClick={() => setTab("fanart")}
          className={`min-h-[40px] flex-1 rounded-full px-3.5 font-syne text-xs font-semibold ${tab === "fanart" ? "bg-clay text-ivory" : "text-muted"}`}
        >
          Fan Art
        </button>
      </div>
      {tab === "comments" ? (
        <SeriesCommentsSection
          workId={workId}
          chapters={chapters.map((c) => ({ id: c.id, label: `Chapter ${c.chapterNumber}${c.title ? ` — ${c.title}` : ""}` }))}
        />
      ) : (
        <SeriesFanArtTab workId={workId} authorId={authorId} />
      )}
    </div>
  );
}

/**
 * Prose work details/landing page — mirrors components/manga/MangaDetailClient.tsx's layout
 * (hero, stats, chapter list, comments, related works), adapted for prose's text-based chapters
 * (word count + lock icon instead of a page thumbnail) and a richer author card (follow + tip,
 * which the manga page doesn't show at all since imported manga has no real author account).
 * Beta feedback: "Mangas have a page that shows manga details... proses dont, fix that."
 */
export default function ProseDetailClient({ workId }: ProseDetailClientProps) {
  const router = useRouter();
  const { profile, user } = useAuth();
  const [series, setSeries] = useState<PublishedSeries | null | undefined>(undefined);
  const [chapters, setChapters] = useState<PublishedChapter[]>([]);
  const [chapterLoading, setChapterLoading] = useState(true);
  const [chapterError, setChapterError] = useState<string | null>(null);
  const [chapterRetry, setChapterRetry] = useState(0);
  const [chapterDiagnostics, setChapterDiagnostics] = useState<string | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [related, setRelated] = useState<PublishedSeries[]>([]);
  // Each chapter's price exactly as the server charges it (series price, admin price for classics,
  // the author's monetisation). Free until it has loaded.
  const [pricing, setPricing] = useState<{ series: PublishedSeries; priceOf: (c: PublishedChapter) => number } | null>(null);
  const priceOf = (c: PublishedChapter) => (pricing && pricing.series === series ? pricing.priceOf(c) : 0);

  // Missing Features sprint, Part 18 — the age gate. Runs once the series has actually loaded (not
  // on every render) so a brief "profile still loading" window never bounces an adult reader.
  useEffect(() => {
    if (series && series.ageRating === "R" && !isAdultReader(profile)) {
      router.replace("/not-allowed");
    }
  }, [series, profile, router]);

  useEffect(() => {
    let cancelled = false;
    setChapterLoading(true);
    setChapterError(null);
    getPublishedSeries(workId).then((s) => {
      if (!cancelled) setSeries(s);
    });
    const unsub = subscribeToSeriesChapters(workId, (c) => {
      if (!cancelled) setChapters(c);
    }, {
      onSuccess: () => { if (!cancelled) { setChapterLoading(false); setChapterError(null); } },
      onError: (error) => { if (!cancelled) { setChapterLoading(false); setChapterError(error.message); } },
    });
    listCreatorProseWorks(8)
      .then((works) => {
        if (!cancelled) setRelated(works.filter((w) => w.id !== workId).slice(0, 4));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsub();
    };
  }, [workId, chapterRetry]);

  useEffect(() => {
    let active = true;
    if (series) {
      chapterPricer(series).then((pricer) => {
        if (active) setPricing({ series, priceOf: pricer });
      }).catch(() => {});
    }
    return () => { active = false; };
  }, [series]);

  async function inspectChapters() {
    if (!user || !series) return;
    setDiagnosing(true);
    setChapterDiagnostics(null);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/chapters/diagnostics?workId=" + encodeURIComponent(workId), {
        cache: "no-store", headers: { Authorization: "Bearer " + token },
      });
      const details = await response.json();
      if (!response.ok) throw new Error(details.message || "Inspection failed.");
      setChapterDiagnostics("Book reports " + (details.reportedPublishedCount ?? 0) +
        " chapters. Firestore contains " + (details.storedChapterDocuments ?? 0) +
        " chapter documents (" + (details.published ?? 0) + " published, " +
        (details.draft ?? 0) + " drafts). " + (details.explanation || ""));
    } catch (error) {
      setChapterDiagnostics(error instanceof Error ? error.message : "Inspection unavailable.");
    } finally { setDiagnosing(false); }
  }
  if (series === null) notFound();

  if (series === undefined) {
    return (
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6">
        <Skeleton className="h-72 w-full rounded-2xl sm:h-96" />
        <div className="mt-8 flex flex-col gap-6 sm:flex-row">
          <Skeleton className="mx-auto h-56 w-40 shrink-0 rounded-xl sm:mx-0 sm:h-72 sm:w-52" />
          <div className="flex-1 space-y-3">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-20 w-full" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="relative h-40 w-full overflow-hidden sm:h-96">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={getOptimizedImageUrl(series.coverImage, 1200)} alt="" aria-hidden="true" className="h-full w-full scale-105 object-cover object-center opacity-70 blur-[2px]" />
        <div className="absolute inset-0 bg-gradient-to-t from-bg via-bg/75 to-bg/10" />
        <div className="absolute inset-x-0 top-14 mx-auto hidden max-w-6xl px-6 sm:block">
          <p className="mb-2 font-syne text-[11px] uppercase tracking-[0.25em] text-gold">ÍléOtaku · {series.isClassic ? "The Classics" : "Original Stories"}</p>
          <h2 className="max-w-3xl break-words font-cinzel text-2xl font-bold leading-tight text-ivory drop-shadow-[0_3px_8px_rgba(0,0,0,0.95)] sm:text-4xl" data-testid="story-backdrop-title">{series.title}</h2>
          {series.authorName && <p className="mt-2 font-noto text-sm text-ivory/85 drop-shadow-[0_2px_5px_black]">by {series.authorName}</p>}
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        <div className="-mt-28 flex flex-col gap-5 sm:-mt-32 sm:flex-row sm:gap-6">
          <div className="relative z-10 mx-auto w-36 shrink-0 overflow-hidden rounded-xl border-4 border-bg bg-bg2 shadow-2xl sm:mx-0 sm:w-52">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={getOptimizedImageUrl(series.coverImage, 600)} alt={series.title} className="aspect-[2/3] h-auto w-full object-contain" />
          </div>

          <div className="relative z-10 flex-1 pt-2 sm:pt-8">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-cinzel text-2xl text-gold sm:sr-only">{series.title}</h1>
              <span className="badge-plat inline-flex items-center gap-1 whitespace-nowrap">
                <Sparkles className="h-3.5 w-3.5" /> {series.isClassic ? "📚 Classic" : "African Original 🌍"}
              </span>
            </div>
            {series.authorName && <p className="mt-1 font-noto text-sm text-muted sm:hidden">by {series.authorName}</p>}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-bg3 px-2.5 py-1 font-noto text-xs text-muted">Prose</span>
              <span className="rounded-full bg-plat/15 px-2.5 py-1 font-noto text-xs font-semibold text-plat2">
                {series.contentRating || "Teen"}
              </span>
              <span className="rounded-full bg-bg3 px-2.5 py-1 font-noto text-xs text-muted">{series.language || "English"}</span>
            </div>

            {series.genres.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {series.genres.map((g) => (
                  <span key={g} className="rounded-full bg-clay/15 px-2 py-0.5 font-noto text-[11px] text-clay2">
                    {g}
                  </span>
                ))}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Link href={`/story/${workId}/read/${chapters[0]?.chapterNumber ?? 1}`} className="btn-primary" data-menu-action="work-read">
                Start Reading
              </Link>
              <AddToLibraryButton mangaId={workId} />
              <ReportButton targetType="series" targetId={workId} compact />
            </div>
            {series.isClassic && <p className="mt-3 font-noto text-xs font-semibold text-gold">Public domain text · {chapterPrice(series, { chapterNumber: FREE_CREATOR_CHAPTERS + 1 }, null) > 0 ? `First ${FREE_CREATOR_CHAPTERS} chapters free` : "Free to read"}</p>}
            <HeaderRatingRow seriesId={workId} />

            <div className="mt-4">
              {!series.isClassic && <SeriesScheduleSection workId={workId} series={series} />}
            </div>

            {series.trailerUrl && (
              <div className="mt-4 max-w-2xl">
                <SeriesTrailerPlayer url={series.trailerUrl} />
              </div>
            )}

            {series.description && (
              <ExpandableText text={series.description} />
            )}

            <LiveStatsStrip workId={workId} initialReads={series.totalReads} initialChapterCount={series.chapterCount} />
            {!!series.totalWordCount && (
              <p className="mt-2 flex items-center gap-1.5 font-noto text-xs text-muted">
                <BookOpen className="h-3.5 w-3.5" /> {series.totalWordCount.toLocaleString()} words total
              </p>
            )}

          </div>
        </div>

        <div className="mt-8">
          <RatingWidget seriesId={workId} />
        </div>

        <div className="mt-12 grid grid-cols-1 gap-10 overflow-x-hidden lg:grid-cols-[1fr_280px]">
          <div className="min-w-0">
            <h2 className="mb-4 font-cinzel text-xl text-text">Chapters</h2>
            {chapterError && (
              <div role="alert" className="mb-4 rounded-xl border border-clay/40 bg-clay/10 p-4">
                <p className="font-syne text-sm font-semibold text-clay2">Could not load chapters</p>
                <p className="mt-1 font-noto text-xs text-muted">{chapterError}</p>
                <button type="button" onClick={() => setChapterRetry((n) => n + 1)}
                  className="mt-3 rounded-full bg-clay px-4 py-2 font-noto text-xs font-semibold text-ivory">
                  Retry chapter list
                </button>
                {user?.uid === series.authorId && (
                  <button type="button" onClick={() => void inspectChapters()} disabled={diagnosing}
                    className="ml-2 mt-3 rounded-full border border-clay/40 px-3 py-2 font-noto text-xs text-clay2 disabled:opacity-50">
                    {diagnosing ? "Inspecting…" : "Inspect chapter storage"}
                  </button>
                )}
                {chapterDiagnostics && <p role="status" className="mt-3 font-noto text-xs text-muted">{chapterDiagnostics}</p>}
              </div>
            )}
            {chapterLoading && chapters.length === 0 ? (
              <div aria-label="Loading chapters" className="flex flex-col gap-2">
                <Skeleton className="h-14 w-full rounded-xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
              </div>
            ) : chapters.length === 0 && !chapterError ? (
              <div className="rounded-xl border border-bg4 bg-bg2 p-4">
                <p className="font-noto text-sm text-muted">No published chapter records were returned.</p>
                {series.chapterCount > 0 && (
                  <p className="mt-2 font-noto text-xs text-clay2">
                    This book reports {series.chapterCount} chapters, but the chapter index is empty.
                    The publisher should check chapter records and publication status.
                  </p>
                )}
                <button type="button" onClick={() => setChapterRetry((n) => n + 1)}
                  className="mt-3 rounded-full border border-bg4 px-3 py-2 font-noto text-xs text-text">
                  Refresh chapters
                </button>
                {user?.uid === series.authorId && <button type="button" onClick={() => void inspectChapters()} disabled={diagnosing} className="ml-2 mt-3 rounded-full border border-clay/40 px-3 py-2 font-noto text-xs text-clay2 disabled:opacity-50">{diagnosing ? "Inspecting…" : "Inspect chapter storage"}</button>}
                {chapterDiagnostics && <p role="status" className="mt-3 font-noto text-xs text-muted">{chapterDiagnostics}</p>}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {chapters.map((c) => (
                  <ChapterRow key={c.id} workId={workId} chapter={c} price={priceOf(c)} />
                ))}
              </div>
            )}

            <div id="comments" className="mt-10 w-full scroll-mt-20">
              <DiscussionSection workId={workId} authorId={series.authorId} chapters={chapters} />
            </div>
          </div>

          <div className="flex flex-col gap-6">
            <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
              <p className="mb-3 font-syne text-xs font-semibold uppercase tracking-wide text-muted">Author</p>
              {series.authorHandle ? (
                <Link href={`/creator/${series.authorHandle}`} className="flex items-center gap-3 transition-opacity hover:opacity-80">
                  <Avatar uid={series.authorId} photoURL={series.authorPhotoURL} displayName={series.authorName} size={40} />
                  <span className="flex items-center gap-1 font-syne text-sm font-semibold text-text">
                    {series.authorName}
                    <VerificationBadge user={{ isVerified: series.authorVerified, verifiedType: series.authorVerifiedType }} size={14} />
                  </span>
                </Link>
              ) : (
                <div className="flex items-center gap-3">
                  <Avatar uid={series.authorId} photoURL={series.authorPhotoURL} displayName={series.authorName} size={40} />
                  <span className="font-syne text-sm font-semibold text-text">{series.authorName}</span>
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {!series.isClassic && <FollowButton targetUid={series.authorId} hideCount />}
                {!series.isClassic && series.authorId && <ProfileGiftButton uid={series.authorId} name={series.authorName ?? "the creator"} context={{ type: "work", workId }} />}
                {!series.isClassic && <TipCreatorButton creatorId={series.authorId} creatorName={series.authorName} mangaId={workId} />}
              </div>
            </div>

            {related.length > 0 && (
              <div>
                <p className="mb-3 font-syne text-xs font-semibold uppercase tracking-wide text-muted">More Prose</p>
                <div className="flex flex-col gap-3">
                  {related.map((w) => (
                    <PublishedWorkCard key={w.id} work={w} />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

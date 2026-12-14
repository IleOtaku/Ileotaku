"use client";

import { earlyAccessUntilMs, inEarlyAccess } from "@/lib/earlyAccess";
import { useEffect, useState } from "react";
import { useUiText } from "@/lib/uiCopy";
import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { ArrowLeft, Star } from "lucide-react";
import AddToLibraryButton from "@/components/manga/AddToLibraryButton";
import BackToSearchButton from "@/components/manga/BackToSearchButton";
import ChapterList from "@/components/manga/ChapterList";
import LiveChatPreview from "@/components/manga/LiveChatPreview";
import LiveStatsStrip from "@/components/manga/LiveStatsStrip";
import MobileCommentFab from "@/components/manga/MobileCommentFab";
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
import { isAdultReader } from "@/lib/ageGate";
import { useAuth } from "@/hooks/useAuth";
import { subscribeToCommentsCount, subscribeToRatings } from "@/lib/firestore";
import { getMangaDetail, getMangaList, proxyImg, type MangaDetailResponse } from "@/lib/manga-api";
import { chapterPricer, getPublishedSeries, subscribeToSeriesChapters } from "@/lib/publishedSeries";
import type { PublishedChapter } from "@/types";
import ExpandableText from "@/components/ui/ExpandableText";

/** Small live star-and-average row shown right under the title — the same average RatingWidget
 * computes further down the page, subscribed independently here since this row renders well
 * before RatingWidget mounts (RatingWidget itself does the read-threshold gate/submit UI; this
 * one is display-only). */
/** Missing Features sprint, Part 13 — "Fan Art (N)" tab alongside Comments, and maps this page's
 * `creator:{workId}:{chapterDocId}`-composite chapter ids down to the bare doc id
 * SeriesCommentsSection/CommentSection actually store comments under. */
function DiscussionSection({
  workId,
  authorId,
  chapters,
}: {
  workId: string;
  authorId?: string;
  chapters: { id: string; chapter: string }[];
}) {
  const [tab, setTab] = useState<"comments" | "fanart">("comments");
  const commentTargets = chapters.map((c) => ({
    id: c.id.startsWith("creator:") ? c.id.split(":")[2] : c.id,
    label: c.chapter,
  }));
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
        <SeriesCommentsSection workId={workId} chapters={commentTargets} />
      ) : (
        <SeriesFanArtTab workId={workId} authorId={authorId ?? ""} />
      )}
    </div>
  );
}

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
        <Star
          key={i}
          className={`h-4 w-4 ${i < Math.round(average) ? "fill-gold text-gold" : "fill-bg4 text-bg4"}`}
        />
      ))}
      <span className="font-noto text-sm text-muted">
        {count > 0 ? `${average.toFixed(1)} (${count.toLocaleString()})` : "No ratings yet"}
      </span>
    </div>
  );
}

export interface MangaDetailClientProps {
  id: string;
  from?: string;
}

/**
 * Owns the manga detail page's data fetch, running entirely in the browser. All content is now a
 * creator-published work read from Firestore (see lib/publishedSeries.ts) — this used to also be
 * where MangaDex/Comick/MangaHook detail lookups ran client-side (those catalogs blocked
 * datacenter IPs, Vercel's included, but not ordinary browser traffic), which no longer applies
 * now that those sources are gone. The parent Server Component (app/manga/[id]/page.tsx) still
 * handles generateMetadata, since that has no client-side equivalent.
 */
export default function MangaDetailClient({ id, from }: MangaDetailClientProps) {
  const ui = useUiText();
  const router = useRouter();
  const { profile } = useAuth();
  const [status, setStatus] = useState<"loading" | "ready" | "not-found">("loading");
  const [detail, setDetail] = useState<MangaDetailResponse["data"] | null>(null);
  const [related, setRelated] = useState<{ id: string; title: string; image: string }[]>([]);
  const [commentCount, setCommentCount] = useState(0);

  useEffect(() => subscribeToCommentsCount(id, setCommentCount), [id]);

  // Missing Features sprint, Part 18 — the age gate.
  useEffect(() => {
    if (detail?.ageRating === "R" && !isAdultReader(profile)) {
      router.replace("/not-allowed");
    }
  }, [detail, profile, router]);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");

    (async () => {
      let loadedDetail: MangaDetailResponse["data"] | undefined;
      try {
        const res = await getMangaDetail(id);
        loadedDetail = res.data;
      } catch {
        loadedDetail = undefined;
      }
      if (cancelled) return;
      if (!loadedDetail) {
        setStatus("not-found");
        return;
      }
      // A prose work has no image-page reading pane — this page (and /reader) only make sense
      // for manga/manhwa/manhua. Redirect straight to its dedicated reader instead of rendering
      // a "Start Reading" button that would lead nowhere useful.
      if (loadedDetail.format?.toLowerCase() === "prose") {
        router.replace(`/story/${encodeURIComponent(id)}`);
        return;
      }

      const relatedRes = await getMangaList(1).catch(() => null);
      if (cancelled) return;

      setDetail(loadedDetail);
      setRelated(
        relatedRes ? relatedRes.data.mangaList.filter((m) => m.id !== id).slice(0, 3) : []
      );
      setStatus("ready");
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Sprint "Polish-2" Part 1: once the initial detail load establishes this is a creator work,
  // subscribe to its live (published-only) chapter list so an edit/turn-to-draft/delete made in
  // the creator's Manage Chapters panel appears on this public page immediately — no refresh.
  useEffect(() => {
    if (!detail || detail.source !== "creator") return;
    // Prices come from the series (its pricing mode, the admin price for licensed comics, the
    // author's monetisation), exactly as the server charges them; never a chapter's stored price.
    let priceOf: (c: PublishedChapter) => number = () => 0;
    let latest: PublishedChapter[] | null = null;
    let active = true;
    const apply = (chapters: PublishedChapter[]) =>
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              chapterList: chapters.map((c) => ({
                id: `creator:${id}:${c.id}`,
                chapter: c.title?.trim() || `Chapter ${c.chapterNumber}`,
                createdAt: c.publishedAt,
                coinPrice: priceOf(c),
                ...(inEarlyAccess(c) ? { earlyAccessUntil: new Date(earlyAccessUntilMs(c.earlyAccessUntil)).toISOString() } : {}),
              })),
            }
          : prev
      );
    getPublishedSeries(id)
      .then((series) => (series ? chapterPricer(series) : null))
      .then((pricer) => {
        if (!active || !pricer) return;
        priceOf = pricer;
        if (latest) apply(latest);
      })
      .catch(() => {});
    const unsub = subscribeToSeriesChapters(id, (chapters) => {
      latest = chapters;
      apply(chapters);
    });
    return () => {
      active = false;
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.source, id]);

  if (status === "not-found") {
    notFound();
  }

  if (status === "loading" || !detail) {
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

  const isCreatorWork = detail.source === "creator";
  const isOpenLicensed = typeof detail.license === "string" && !!detail.licenseURL;

  const chapters = detail.chapterList ?? [];
  const genres = detail.genres ?? [];
  const isManhwa = genres.some((g) => g.toLowerCase() === "manhwa");
  const format = detail.format || (isManhwa ? "Manhwa" : "Manga");
  const contentRating = detail.contentRating || "Teen";
  const language = detail.language || "English";

  return (
    <div>
      <div className="relative h-72 w-full overflow-hidden sm:h-96">
        {/* Above-the-fold hero banner — deliberately not lazy so it's requested immediately. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={proxyImg(detail.image)} alt={detail.title} className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-bg via-bg/70 to-transparent" />
        <div className="absolute left-4 top-4 sm:left-6 sm:top-6">
          {from === "search" ? (
            <BackToSearchButton />
          ) : (
            <Link
              href="/reader"
              className="inline-flex items-center gap-1.5 rounded-full bg-bg/70 px-3 py-1.5 font-noto text-xs font-semibold text-ivory backdrop-blur transition-colors hover:bg-bg/90"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Browse
            </Link>
          )}
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        <div className="-mt-24 flex flex-col gap-6 sm:-mt-32 sm:flex-row">
          <div className="relative z-10 mx-auto -mt-8 w-40 shrink-0 overflow-hidden rounded-xl border-4 border-bg shadow-2xl sm:mx-0 sm:mt-0 sm:w-52">
            {/* Above-the-fold poster — deliberately not lazy. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={proxyImg(detail.image)}
              alt={detail.title}
              className="aspect-[3/4] w-full object-cover"
            />
          </div>

          <div className="relative z-10 flex-1 pt-2 sm:pt-8">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-cinzel text-2xl text-text sm:text-3xl">{detail.title}</h1>
              {isCreatorWork && !isOpenLicensed && (
                <span className="badge-plat inline-flex items-center gap-1 whitespace-nowrap">
                  African Original 🌍
                </span>
              )}
            </div>
            {detail.author && <p className="mt-1 font-noto text-sm text-muted">by {detail.author}</p>}
            {isOpenLicensed && (
              <div className="mt-4 rounded-xl border border-gold/30 bg-gold/10 p-3">
                <p className="font-syne text-xs font-semibold text-gold">Open-licensed comic · {chapters.some((c) => (c.coinPrice ?? 0) > 0) ? "First 5 chapters free" : "Free to read"}</p>
                <p className="mt-1 font-noto text-xs leading-relaxed text-text">{String(detail.attribution ?? "")}</p>
                <a href={String(detail.licenseURL)} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block font-noto text-xs text-clay2 underline">View license: {String(detail.license)}</a>
                {typeof detail.originalSourceURL === "string" && <a href={detail.originalSourceURL} target="_blank" rel="noopener noreferrer" className="ml-3 font-noto text-xs text-clay2 underline">Original creator website</a>}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {detail.status && (
                <span className="rounded-full bg-green/15 px-2.5 py-1 font-noto text-xs font-semibold text-green2">
                  {detail.status}
                </span>
              )}
              <span className="rounded-full bg-bg3 px-2.5 py-1 font-noto text-xs text-muted">
                {format}
              </span>
              <span className="rounded-full bg-plat/15 px-2.5 py-1 font-noto text-xs font-semibold text-plat2">
                {contentRating}
              </span>
              <span className="rounded-full bg-bg3 px-2.5 py-1 font-noto text-xs text-muted">
                {language}
              </span>
            </div>

            {genres.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {genres.map((g) => (
                  <span
                    key={g}
                    className="rounded-full bg-clay/15 px-2 py-0.5 font-noto text-[11px] text-clay2"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}

            <HeaderRatingRow seriesId={id} />

            <div className="mt-4">
              <SeriesScheduleSection workId={id} series={detail} />
            </div>

            {detail.trailerUrl && (
              <div className="mt-4 max-w-2xl">
                <SeriesTrailerPlayer url={detail.trailerUrl} />
              </div>
            )}

            {detail.description && (
              <ExpandableText text={detail.description} moreLabel={ui("Read more")} lessLabel={ui("Show less")} />
            )}

            <LiveStatsStrip workId={id} />

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href={`/reader?id=${encodeURIComponent(id)}`} className="btn-primary" data-menu-action="work-read">
                Start Reading
              </Link>
              <AddToLibraryButton mangaId={id} />
              <ReportButton targetType="series" targetId={id} compact />
            </div>
          </div>
        </div>

        <div className="mt-8">
          <RatingWidget seriesId={id} />
        </div>

        <div className="mt-12 grid grid-cols-1 gap-10 overflow-x-hidden lg:grid-cols-[1fr_280px]">
          <div className="min-w-0">
            <h2 className="mb-4 font-cinzel text-xl text-text">{ui("Chapters")}</h2>
            <ChapterList mangaId={id} chapters={chapters} />

            <div id="comments" className="w-full scroll-mt-20">
              <DiscussionSection workId={id} authorId={detail.authorId} chapters={chapters} />
            </div>

            <LiveChatPreview mangaId={id} />
          </div>

          <div className="flex flex-col gap-6">
            {detail.author && (
              <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
                <p className="mb-3 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
                  Creator
                </p>
                {isCreatorWork && detail.authorHandle ? (
                  <Link
                    href={`/creator/${detail.authorHandle}`}
                    className="flex items-center gap-3 transition-opacity hover:opacity-80"
                  >
                    <Avatar uid={detail.authorId} photoURL={detail.authorPhotoURL} displayName={detail.author} size={40} />
                    <span className="font-syne text-sm font-semibold text-text">{detail.author}</span>
                  </Link>
                ) : (
                  <div className="flex items-center gap-3">
                    <Avatar displayName={detail.author} size={40} />
                    <span className="font-syne text-sm font-semibold text-text">{detail.author}</span>
                  </div>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {detail.authorId && <FollowButton targetUid={detail.authorId} hideCount />}
                  {isCreatorWork && !isOpenLicensed && detail.authorId && (
                    <ProfileGiftButton uid={detail.authorId} name={detail.author ?? "the creator"} context={{ type: "work", workId: id }} />
                  )}
                  <TipCreatorButton
                    creatorId={isCreatorWork && !isOpenLicensed && detail.authorId ? detail.authorId : null}
                    creatorName={detail.author}
                    mangaId={id}
                  />
                </div>
              </div>
            )}

            {related.length > 0 && (
              <div>
                <p className="mb-3 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
                  Related Series
                </p>
                <div className="flex flex-col gap-2">
                  {related.map((m) => (
                    <Link
                      key={m.id}
                      href={`/manga/${encodeURIComponent(m.id)}`}
                      className="flex items-center gap-3 rounded-xl border border-bg4 bg-bg2 p-2 transition-colors hover:border-clay"
                    >
                      <div className="h-14 w-10 shrink-0 overflow-hidden rounded bg-bg3">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          loading="lazy"
                          src={proxyImg(m.image)}
                          alt={m.title}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <span className="truncate font-noto text-xs text-text">{m.title}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <MobileCommentFab commentCount={commentCount} />
    </div>
  );
}

"use client";

import Link from "next/link";
import { Star } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { filterForAudience, isAdultReader } from "@/lib/ageGate";
import { proxyImg } from "@/lib/manga-api";
import { tierToBadgeUser, type VerificationTier } from "@/lib/verification";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import type { PublishedSeries } from "@/types";

function seriesHref(work: PublishedSeries): string {
  return work.format?.toLowerCase() === "prose" ? `/story/${work.id}` : `/manga/${encodeURIComponent(work.id)}`;
}

/**
 * Missing Features sprint, Part 18 — Explore's work-card grid, now a client component so it can
 * apply the age gate against the SIGNED-IN VIEWER'S OWN `isAdult` flag: Explore's own data fetch
 * (app/explore/page.tsx) is a Server Component with no per-visitor auth context, so filtering has
 * to happen here, client-side, once the viewer's profile has actually loaded. A series with no
 * `ageRating` set (everything published before this gate existed) is never hidden by it.
 */
export default function AgeFilteredWorkGrid({
  works,
  emptyText,
  accent,
  showCta,
}: {
  works: PublishedSeries[];
  emptyText: string;
  accent?: "plat";
  showCta?: boolean;
}) {
  const { profile } = useAuth();
  const visible = filterForAudience(works, isAdultReader(profile));

  if (visible.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-muted2 p-8 text-center">
        <p className="font-noto text-sm text-muted">{emptyText}</p>
        {showCta && (
          <Link href="/creator" className="btn-primary text-sm">
            Become a Creator
          </Link>
        )}
      </div>
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {visible.map((work) => (
        <Link
          key={work.id}
          href={seriesHref(work)}
          className={`group overflow-hidden rounded-2xl border bg-bg2 transition-colors hover:border-clay ${
            accent === "plat" ? "border-plat/30" : "border-bg4"
          }`}
        >
          <div className="aspect-[16/9] overflow-hidden bg-bg3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              loading="lazy"
              src={proxyImg(work.coverImage)}
              alt={work.title}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          </div>
          <div className="p-4">
            {work.format?.toLowerCase() === "prose" && (
              <span className="badge-plat mb-2 inline-flex items-center gap-1 whitespace-nowrap">📖 Prose</span>
            )}
            <p className="truncate font-syne text-base font-semibold text-text">{work.title}</p>
            <p className="mt-0.5 flex items-center gap-1 truncate font-noto text-xs text-muted">
              {work.authorName}
              <VerificationBadge user={tierToBadgeUser(work.authorVerifiedType as VerificationTier | null | undefined)} size={12} />
            </p>
            {work.averageRating > 0 && (
              <p className="mt-1 flex items-center gap-1 font-noto text-xs text-gold2">
                <Star className="h-3 w-3 fill-gold text-gold" /> {work.averageRating.toFixed(1)}
              </p>
            )}
          </div>
        </Link>
      ))}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import { filterForAudience, isAdultReader } from "@/lib/ageGate";
import { proxyImg } from "@/lib/manga-api";
import { tierToBadgeUser, type VerificationTier } from "@/lib/verification";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import type { PublishedSeries } from "@/types";

function seriesHref(work: PublishedSeries): string {
  return work.format?.toLowerCase() === "prose" ? `/story/${work.id}` : `/manga/${encodeURIComponent(work.id)}`;
}

/** Missing Features sprint, Part 18 — Explore's "African Originals" hero grid, split out as its
 * own client component for the same reason as AgeFilteredWorkGrid: the age gate needs the signed-in
 * viewer's own `isAdult` flag, which the Server Component page has no way to read. */
export default function AfricanOriginalsGrid({ works }: { works: PublishedSeries[] }) {
  const { profile } = useAuth();
  const visible = filterForAudience(works, isAdultReader(profile));

  return (
    <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {visible.map((work) => (
        <Link
          key={work.id}
          href={seriesHref(work)}
          className="group overflow-hidden rounded-2xl border border-ivory/15 bg-bg/70 backdrop-blur transition-colors hover:border-gold"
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
            <span className="badge-plat mb-2 inline-flex items-center gap-1 whitespace-nowrap">African Original 🌍</span>
            <p className="truncate font-syne text-base font-semibold text-ivory">{work.title}</p>
            <p className="mt-0.5 flex items-center gap-1 truncate font-noto text-xs text-ivory/70">
              {work.authorName}
              <VerificationBadge user={tierToBadgeUser(work.authorVerifiedType as VerificationTier | null | undefined)} size={12} />
            </p>
            {work.genres.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {work.genres.slice(0, 3).map((g) => (
                  <span key={g} className="rounded-full bg-ivory/10 px-2 py-0.5 font-noto text-[10px] text-ivory/80">
                    {g}
                  </span>
                ))}
              </div>
            )}
          </div>
        </Link>
      ))}
    </div>
  );
}

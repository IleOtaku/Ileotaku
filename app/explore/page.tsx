import type { Metadata } from "next";
import Link from "next/link";
import AfricanOriginalsGrid from "@/components/explore/AfricanOriginalsGrid";
import AgeFilteredWorkGrid from "@/components/explore/AgeFilteredWorkGrid";
import EmailSignupForm from "@/components/explore/EmailSignupForm";
import GenreBrowser from "@/components/explore/GenreBrowser";
import SpotlightCreatorLive from "@/components/explore/SpotlightCreatorLive";
import TrendingSoundsSection, { TrendingSoundsEmpty } from "@/components/explore/TrendingSoundsSection";
import Trending from "@/components/landing/Trending";
import Reveal from "@/components/landing/Reveal";
import { SectionEyebrow } from "@/components/ui";
import {
  getAfricanOriginals,
  getClassicsShelf,
  getVintageComicsShelf,
  getOpenLicensedComicsShelf,
  getFeaturedPublishedSeries,
  getTopRatedPublishedSeries,
  listCreatorProseWorks,
} from "@/lib/publishedSeries";
import { getTrendingSounds } from "@/lib/sounds";

export const metadata: Metadata = {
  title: "Explore",
};

function SectionHeader({
  eyebrow,
  title,
  viewAllHref,
}: {
  eyebrow: string;
  title: string;
  viewAllHref?: string;
}) {
  return (
    <div className="mb-6 flex items-end justify-between gap-4">
      <div>
        <SectionEyebrow>{eyebrow}</SectionEyebrow>
        <h2 className="font-cinzel text-2xl text-text sm:text-3xl">{title}</h2>
      </div>
      {viewAllHref && (
        <Link
          href={viewAllHref}
          className="hidden shrink-0 font-syne text-sm text-gold hover:underline sm:block"
        >
          View All →
        </Link>
      )}
    </div>
  );
}

// This page queries the live catalog. Never try Firestore during CI prerendering.
export const dynamic = "force-dynamic";

export default async function ExplorePage() {
  const africanOriginals = await getAfricanOriginals(12);
  const featuredWorks = await getFeaturedPublishedSeries(6);
  const latestProse = await listCreatorProseWorks(6);
  const topRated = await getTopRatedPublishedSeries(6);
  const classics = await getClassicsShelf(12);
  const openComics = await getOpenLicensedComicsShelf(12);
  const vintageComics = await getVintageComicsShelf(12);

  const trendingSounds = await getTrendingSounds(6);

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
      <div className="mb-14 text-center">
        <h1 className="font-cinzel text-3xl text-text sm:text-4xl">Explore ÍléOtaku</h1>
        <p className="mx-auto mt-2 max-w-xl font-noto text-sm text-muted">
          Every corner of the catalog — manga, prose, and the creators building Africa&apos;s next
          big story.
        </p>
      </div>

      {/* African Originals — prominent, top of page */}
      <Reveal>
        <section className="relative mb-16 overflow-hidden rounded-3xl border border-gold/30 bg-gradient-to-br from-clay via-bg2 to-gold/20 px-6 py-12 sm:px-12">
          <div
            className="pointer-events-none absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                "radial-gradient(circle at 15% 20%, #f0c96a, transparent 45%), radial-gradient(circle at 85% 80%, #3d6b4f, transparent 45%)",
            }}
          />
          <div className="relative">
            <SectionEyebrow>🌍 African Originals</SectionEyebrow>
            {africanOriginals.length === 0 ? (
              <>
                <h2 className="max-w-xl font-cinzel text-2xl text-ivory sm:text-3xl">
                  Coming Soon — Our creators are uploading now
                </h2>
                <p className="mt-3 max-w-lg font-noto text-sm text-ivory/80">
                  A dedicated home for stories written, drawn and lettered entirely by African
                  creators. Be first to know when the first titles go live.
                </p>
                <div className="mt-6">
                  <EmailSignupForm />
                </div>
              </>
            ) : (
              <>
                <h2 className="max-w-xl font-cinzel text-2xl text-ivory sm:text-3xl">
                  Stories written, drawn and lettered by African creators
                </h2>
                <AfricanOriginalsGrid works={africanOriginals} />
              </>
            )}
          </div>
        </section>
      </Reveal>

      {/* Featured Creator Works */}
      <Reveal>
        <section className="mb-16">
          <SectionHeader eyebrow="⭐ Featured Creator Works" title="Hand-picked by our editors" viewAllHref="/search" />
          <AgeFilteredWorkGrid works={featuredWorks} emptyText="No featured works yet — check back soon." showCta />
        </section>
      </Reveal>

      {/* Browse by Genre */}
      <Reveal>
        <section className="mb-16">
          <SectionHeader eyebrow="🎭 Browse by Genre" title="Find your next obsession" />
          <GenreBrowser />
        </section>
      </Reveal>

      {/* Latest Prose Stories */}
      <Reveal>
        <section className="mb-16">
          <SectionHeader eyebrow="📖 Latest Prose Stories" title="Text-first tales, chapter by chapter" viewAllHref="/search?tab=works&format=prose" />
          <AgeFilteredWorkGrid works={latestProse} emptyText="No prose stories published yet — be the first creator to publish one!" accent="plat" showCta />
        </section>
      </Reveal>

      {vintageComics.length > 0 && (
        <Reveal>
          <section id="vintage-comics" className="mb-16 scroll-mt-24">
            <SectionHeader eyebrow="🖋️ Vintage comics & early manga" title="Newly added from the public domain" />
            <AgeFilteredWorkGrid works={vintageComics} emptyText="" accent="plat" />
            <p className="mt-3 font-noto text-xs text-muted">
              Comic strips and picture scrolls whose creators died over 70 years ago, scanned from Wikimedia Commons.
            </p>
          </section>
        </Reveal>
      )}

      {/* Public-domain classics, separate from ranked creator works. */}
      <Reveal>
        <section id="classics" className="mb-16 scroll-mt-24">
          <SectionHeader eyebrow="📚 Classics" title="Timeless stories, public domain" viewAllHref="/classics" />
          <AgeFilteredWorkGrid works={classics} emptyText="The Classics shelf is being prepared." accent="plat" />
          <p className="mt-3 font-noto text-xs text-muted">Public domain text. The first five chapters of every book are free.</p>
        </section>
      </Reveal>

      <Reveal>
        <section id="open-comics" className="mb-16 scroll-mt-24">
          <SectionHeader eyebrow="📖 Open-licensed comics" title="Open comics, properly credited" />
          <AgeFilteredWorkGrid works={openComics} emptyText="Our licensed comic collection is being prepared." />
          <p className="mt-3 font-noto text-xs text-muted">
            Openly licensed artwork, with creator and translation attribution. The first five chapters are always free.
          </p>
        </section>
      </Reveal>

      {/* Trending by reads */}
      <Reveal>
        <section className="mb-16">
          <Trending />
        </section>
      </Reveal>

      {/* Top Rated */}
      <Reveal>
        <section className="mb-16">
          <SectionHeader eyebrow="🏆 Top Rated" title="Readers' favorites" viewAllHref="/search?sort=highest-rated" />
          <AgeFilteredWorkGrid works={topRated} emptyText="No ratings yet — be the first to rate a series." />
        </section>
      </Reveal>

      {/* Spotlight Creator */}
      <Reveal>
        <section>
          <SectionHeader eyebrow="🎨 Spotlight Creator" title="Creator of the week" />
          <SpotlightCreatorLive />
        </section>
      </Reveal>

      {/* Trending Sounds */}
      <Reveal>
        <section className="mt-16">
          <SectionHeader eyebrow="🎵 Trending Sounds" title="What's playing in the Creator Feed" viewAllHref="/feed" />
          {trendingSounds.length === 0 ? (
            <TrendingSoundsEmpty />
          ) : (
            <TrendingSoundsSection sounds={trendingSounds} />
          )}
        </section>
      </Reveal>
    </div>
  );
}

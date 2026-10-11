"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useUiText } from "@/lib/uiCopy";
import { ArrowRight, BookOpen, Compass, Plus, Sparkles, Users } from "lucide-react";
import NativeAdCard from "@/components/ads/NativeAdCard";
import PropellerAdsScript from "@/components/ads/PropellerAdsScript";
import CreatorSection from "@/components/landing/CreatorSection";
import CtaBanner from "@/components/landing/CtaBanner";
import Hero from "@/components/landing/Hero";
import HowItWorks from "@/components/landing/HowItWorks";
import Marquee from "@/components/landing/Marquee";
import PricingPreview from "@/components/landing/PricingPreview";
import Reveal from "@/components/landing/Reveal";
import { SectionEyebrow, Skeleton } from "@/components/ui";
import CoinRoulette from "@/components/monetisation/CoinRoulette";
import FriendActivity from "@/components/social/FriendActivity";
import StoriesBar from "@/components/stories/StoriesBar";
import StoryCreateModal from "@/components/stories/StoryCreateModal";
import { useAuth } from "@/hooks/useAuth";
import { proxyImg } from "@/lib/manga-api";
import { timeOfDayGreeting } from "@/lib/utils";
import type { PublishedSeries } from "@/types";
import BirthdayBanner from "./BirthdayBanner";
import ContinueReadingRow from "./ContinueReadingRow";
import CreatorUpdatesSection from "./CreatorUpdatesSection";
import CommunityChallengeBanner from "./CommunityChallengeBanner";
import LatestFromFollowingSection from "./LatestFromFollowingSection";
import MonthlyChallengeCard from "./MonthlyChallengeCard";
import PlatinumUpsellBanner from "./PlatinumUpsellBanner";
import RecommendedForYouSection from "./RecommendedForYouSection";
import StreakCard from "./StreakCard";

export interface HomeClientProps {
  /** The Trending server component, pre-rendered on the server and passed down as a slot —
   * client components can't import an async Server Component directly, so the page renders
   * it and hands the resolved element down here to use in both the logged-out and feed views. */
  trendingSlot: ReactNode;
  /** Real published creator works, fetched server-side the same way (see app/page.tsx) — falls
   * back to the static "Coming Soon" placeholder rail below only while the catalog is empty. */
  africanOriginals: PublishedSeries[];
}

// Static placeholder rail — only shown while the real catalog (africanOriginals prop) is empty.
const AFRICAN_ORIGINALS_PLACEHOLDER = [
  { title: "Untold: Griot Chronicles", accent: "from-clay to-clay2" },
  { title: "Savanna Skyline", accent: "from-gold to-gold2" },
  { title: "Delta Requiem", accent: "from-green to-green2" },
];

function HomeSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
      <Skeleton className="h-9 w-64 rounded-lg" />
      <Skeleton className="mt-3 h-4 w-40 rounded-lg" />
      <div className="mt-10 flex gap-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-48 w-32 shrink-0 rounded-xl" />
        ))}
      </div>
    </div>
  );
}

/** Home page: full landing pitch when signed out, a personalised feed when signed in. */
export default function HomeClient({ trendingSlot, africanOriginals }: HomeClientProps) {
  const { user, profile, loading } = useAuth();
  const ui = useUiText();
  // Beta feedback: "Add a plus icon floating in our home screen so we can add stories with it
  // too." Declared here, above the early returns below, since hooks can't be called conditionally.
  const [createStoryOpen, setCreateStoryOpen] = useState(false);

  // Never flash the wrong state — hold a skeleton until Firebase auth has resolved.
  if (loading) {
    return <HomeSkeleton />;
  }

  if (!user) {
    return (
      <>
        <Hero />
        <Marquee />
        {trendingSlot}
        <HowItWorks />
        <CreatorSection />
        <PricingPreview />
        <CtaBanner />
      </>
    );
  }

  const name = profile?.displayName ?? user.displayName ?? "Reader";
  const greeting = ui(timeOfDayGreeting());
  const readingList = profile?.readingList ?? [];
  const following = profile?.following ?? [];
  const isPlatinum = profile?.isPlatinum === true;

  return (
    <div className="relative mx-auto w-full min-w-0 max-w-7xl px-3 py-6 sm:px-6 sm:py-9">
      <PropellerAdsScript placement="home" />
      <section className="mb-7 overflow-hidden rounded-3xl border border-gold/20 bg-bg2/50 px-3 py-4 sm:p-5" aria-label={ui("Community stories")}>
        <div className="mb-3 flex items-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-clay" />
          <p className="font-syne text-[11px] font-bold uppercase tracking-[.2em] text-gold">{ui("Stories from your circle")}</p>
        </div>
        <StoriesBar />
      </section>

      {/* bottom-left, matching the fixed offsets other floating action buttons in the app use. */}
      <button
        type="button"
        onClick={() => setCreateStoryOpen(true)}
        aria-label={ui("Add a story")}
        title="Create a story"
        className="fixed bottom-20 right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full border border-gold/30 bg-clay text-ivory shadow-[0_8px_32px_rgba(0,0,0,.45)] transition-transform hover:scale-105 sm:bottom-6 sm:right-6"
      >
        <Plus className="h-5 w-5" />
      </button>
      <StoryCreateModal open={createStoryOpen} onClose={() => setCreateStoryOpen(false)} />

      <Reveal>
        <section className="relative isolate overflow-hidden rounded-[2rem] border border-gold/20 bg-[radial-gradient(ellipse_at_83%_20%,rgba(212,168,67,.19),transparent_53%),linear-gradient(125deg,#201911,#110e0b_72%)] p-5 shadow-[0_16px_65px_rgba(0,0,0,.16)] sm:p-8">
          <span aria-hidden="true" className="pointer-events-none absolute -right-24 -top-20 h-80 w-80 rounded-full border border-gold/10" />
          <span aria-hidden="true" className="pointer-events-none absolute -right-10 -top-4 h-60 w-60 rounded-full border border-gold/10" />
          <div className="relative grid min-w-0 gap-6 sm:grid-cols-[minmax(0,1fr)_190px] sm:items-center lg:grid-cols-[minmax(0,1fr)_250px]">
            <div className="min-w-0">
              <p className="flex items-center gap-2 font-syne text-[10px] font-semibold uppercase tracking-[.22em] text-gold">
                <Sparkles className="h-3.5 w-3.5" /> Your reading universe
              </p>
              <h1 className="mt-4 break-words font-cinzel text-[clamp(1.55rem,4vw,2.9rem)] leading-tight text-ivory [overflow-wrap:anywhere]">
                {greeting}, <span className="text-gold">{name}</span>
              </h1>
              <p className="mt-3 max-w-lg font-noto text-sm leading-relaxed text-ivory/65">
                One home for stories worth staying up for, creators worth following, and chapters you cannot put down.
              </p>
              <div className="mt-6 flex flex-wrap gap-2">
                <Link href="/explore" className="inline-flex items-center gap-2 rounded-full bg-clay px-4 py-2.5 font-syne text-xs font-semibold text-ivory hover:bg-clay2">
                  <Compass className="h-4 w-4" /> {ui("Discover stories")}
                </Link>
                <Link href="/feed" className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/5 px-4 py-2.5 font-syne text-xs font-semibold text-ivory hover:bg-white/10">
                  <Users className="h-4 w-4" /> {ui("Community feed")}
                </Link>
              </div>
            </div>
            <div className="relative hidden min-w-0 sm:block">
              {africanOriginals[0]?.coverImage ? (
                <Link href={africanOriginals[0].format?.toLowerCase() === "prose" ? `/story/${encodeURIComponent(africanOriginals[0].id)}` : `/manga/${encodeURIComponent(africanOriginals[0].id)}`}
                  className="group block overflow-hidden rounded-2xl border border-gold/30 bg-bg3 p-2 shadow-2xl">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={proxyImg(africanOriginals[0].coverImage)} alt={africanOriginals[0].title}
                    className="aspect-[3/4] w-full rounded-xl object-cover transition-transform group-hover:scale-[1.03]" />
                  <span className="mt-2 flex min-w-0 items-center justify-between gap-2 px-1 font-syne text-[11px] text-ivory">
                    <span className="min-w-0 truncate">{africanOriginals[0].title}</span><ArrowRight className="h-3.5 w-3.5 shrink-0 text-gold" />
                  </span>
                </Link>
              ) : (
                <div className="flex aspect-[4/5] flex-col items-center justify-center gap-3 rounded-2xl border border-gold/20 bg-gradient-to-br from-clay/20 to-bg3 p-5 text-center">
                  <BookOpen className="h-14 w-14 text-gold" />
                  <span className="font-cinzel text-xl text-ivory">{ui("Discover the next chapter")}</span>
                </div>
              )}
            </div>
          </div>
        </section>
      </Reveal>

      <BirthdayBanner />

      <Reveal>
        <div className="mt-6">
          <CommunityChallengeBanner />
        </div>
      </Reveal>

      <section className="mt-8 rounded-3xl border border-bg4/70 bg-bg2/40 p-4 sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <SectionEyebrow>{ui("Continue Reading")}</SectionEyebrow>
          <Link href="/profile" className="font-syne text-xs text-gold hover:underline">
            View All
          </Link>
        </div>
        <ContinueReadingRow mangaIds={readingList} />
      </section>

      <Reveal>
        <section className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <SectionEyebrow>{ui("Creator Updates")}</SectionEyebrow>
            <Link href="/feed" className="font-syne text-xs text-gold hover:underline">
              View All
            </Link>
          </div>
          <CreatorUpdatesSection />
        </section>
      </Reveal>

      <div className="mt-8"><NativeAdCard location="home" /></div>

      <Reveal>
        <section className="mt-8 grid gap-6 sm:grid-cols-3">
          <div>
            <SectionEyebrow>{ui("Daily Spin")}</SectionEyebrow>
            <CoinRoulette />
          </div>
          <div>
            <SectionEyebrow>{ui("Keep Your Streak")}</SectionEyebrow>
            <StreakCard />
          </div>
          <div>
            <SectionEyebrow>{ui("Reading Goal")}</SectionEyebrow>
            <MonthlyChallengeCard />
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section className="mt-8">
          <SectionEyebrow>{ui("Friend Activity")}</SectionEyebrow>
          <FriendActivity />
        </section>
      </Reveal>

      <Reveal>
        <section className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <SectionEyebrow>{ui("Recommended for You 📖")}</SectionEyebrow>
          </div>
          <RecommendedForYouSection uid={user.uid} />
        </section>
      </Reveal>

      <Reveal>
        <section className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <SectionEyebrow>{ui("Trending Today")}</SectionEyebrow>
            <Link href="/explore" className="font-syne text-xs text-gold hover:underline">
              View All
            </Link>
          </div>
          {trendingSlot}
        </section>
      </Reveal>

      <Reveal>
        <section className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <SectionEyebrow>{ui("African Originals")}</SectionEyebrow>
            <Link href="/explore" className="font-syne text-xs text-gold hover:underline">
              View All
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {africanOriginals.length > 0
              ? africanOriginals.map((work) => (
                  <Link
                    key={work.id}
                    href={`/manga/${encodeURIComponent(work.id)}`}
                    className="group relative flex aspect-[3/4] flex-col justify-end overflow-hidden rounded-2xl bg-bg3 p-4"
                  >
                    {work.coverImage && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
            loading="lazy"
                        src={proxyImg(work.coverImage)}
                        alt={work.title}
                        className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-bg via-bg/40 to-transparent" />
                    <span className="badge-plat absolute right-3 top-3 whitespace-nowrap">
                      African Original 🌍
                    </span>
                    <p className="relative font-cinzel text-sm text-ivory drop-shadow">{work.title}</p>
                  </Link>
                ))
              : AFRICAN_ORIGINALS_PLACEHOLDER.map((item) => (
                  <div
                    key={item.title}
                    className={`relative flex aspect-[3/4] flex-col justify-end overflow-hidden rounded-2xl bg-gradient-to-br p-4 ${item.accent}`}
                  >
                    <span className="absolute right-3 top-3 rounded-full bg-bg/70 px-2.5 py-1 font-syne text-[10px] font-bold uppercase tracking-wide text-ivory">
                      Coming Soon
                    </span>
                    <p className="font-cinzel text-sm text-ivory drop-shadow">{item.title}</p>
                  </div>
                ))}
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <SectionEyebrow>{ui("Latest from Creators You Follow")}</SectionEyebrow>
            <Link href="/explore" className="font-syne text-xs text-gold hover:underline">
              View All
            </Link>
          </div>
          <LatestFromFollowingSection followingUids={following} />
        </section>
      </Reveal>

      {!isPlatinum && (
        <Reveal>
          <div className="mt-8">
            <PlatinumUpsellBanner />
          </div>
        </Reveal>
      )}
    </div>
  );
}

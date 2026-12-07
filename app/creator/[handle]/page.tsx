import { SITE_URL } from "@/lib/server/publicSeo";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Sparkles } from "lucide-react";
import { getCoverBackgroundStyle } from "@/lib/coverStyles";
import AvatarLightbox from "@/components/ui/AvatarLightbox";
import { PlatinumBadge } from "@/components/ui/Badges";
import { BirthdayBadge } from "@/components/ui/BirthdayBadge";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import { getUserByHandle } from "@/lib/firestore";
import { getPostsByCreator } from "@/lib/creatorFeed";
import { getPublishedSeriesByAuthor } from "@/lib/publishedSeries";
import CreatorProfileTabs from "@/components/creator/CreatorProfileTabs";
import TipCreatorButton from "@/components/monetisation/TipCreatorButton";
import ProfileGiftButton from "@/components/gifts/ProfileGiftButton";
import GiftWall from "@/components/gifts/GiftWall";
import BlockButton from "@/components/social/BlockButton";
import BlockedContentGate from "@/components/social/BlockedContentGate";
import CurrentlyReadingCard from "@/components/social/CurrentlyReadingCard";
import FollowButton from "@/components/social/FollowButton";
import MessageButton from "@/components/social/MessageButton";
import ProfileVisitRecorder from "@/components/social/ProfileVisitRecorder";
import ReportButton from "@/components/social/ReportButton";
import NowPlayingCard from "@/components/spotify/NowPlayingCard";
import type { CreatorPost, PublishedSeries, UserProfile } from "@/types";
import { FlairName } from "@/components/oba/FlairName";
import ObaPresence from "@/components/oba/ObaPresence";

interface CreatorProfilePageProps {
  params: Promise<{ handle: string }>;
}

/** Firestore reads can fail for reasons besides "not found" (rules not yet redeployed, a
 * transient outage, etc.) — never let that hard-crash a public page; treat it as not-found. */
async function safeGetUserByHandle(handle: string): Promise<UserProfile | null> {
  try {
    return await getUserByHandle(handle);
  } catch {
    return null;
  }
}

async function safeGetPublishedWorks(handle: string | undefined, uid: string): Promise<PublishedSeries[]> {
  try {
    return await getPublishedSeriesByAuthor({ handle, uid });
  } catch {
    return [];
  }
}

async function safeGetPosts(uid: string): Promise<CreatorPost[]> {
  try {
    return await getPostsByCreator(uid);
  } catch {
    return [];
  }
}

export async function generateMetadata({
  params,
}: CreatorProfilePageProps): Promise<Metadata> {
  const { handle } = await params;
  const creator = await safeGetUserByHandle(handle);
  if (!creator) return { title: "Creator", robots: { index: false, follow: false } };
  const penName = creator.displayName || creator.handle || "Creator";
  const canonical = SITE_URL + "/creator/" + encodeURIComponent(creator.handle || handle);
  const bio = String(creator.bio || "").slice(0, 300);
  const description = bio || `Read original manga, comics and prose stories by ${penName} (@${creator.handle || handle}) on ÍléOtaku.`;
  return {
    title: `${penName} (@${creator.handle || handle}) | Author & Stories`,
    description,
    keywords: [penName, creator.handle || handle, "ÍléOtaku", "author", "pen name"],
    alternates: { canonical },
    openGraph: { type: "profile", title: `${penName} on ÍléOtaku`, description, url: canonical,
      images: creator.photoURL ? [creator.photoURL] : [] },
    twitter: { card: "summary_large_image", title: penName, description,
      images: creator.photoURL ? [creator.photoURL] : [] },
    robots: { index: true, follow: true },
  };
}

/** Public creator profile: banner, avatar, badges, aggregate stats, and Posts/Works/About tabs. */
export default async function CreatorProfilePage({ params }: CreatorProfilePageProps) {
  const { handle } = await params;
  const creator = await safeGetUserByHandle(handle);
  if (!creator) {
    notFound();
  }

  const [works, posts] = await Promise.all([
    safeGetPublishedWorks(creator.handle, creator.uid),
    safeGetPosts(creator.uid),
  ]);
  const totalReads = works.reduce((sum, w) => {
    const current = typeof w.totalReads === "number" && Number.isFinite(w.totalReads) ? w.totalReads : 0;
    const legacy = typeof (w as PublishedSeries & { views?: number }).views === "number" && Number.isFinite((w as PublishedSeries & { views?: number }).views) ? (w as PublishedSeries & { views?: number }).views! : 0;
    return sum + Math.max(0, current, legacy);
  }, 0);
  const followerCount = creator.followers?.length ?? 0;
  // createdAt can be missing (or unparseable) on older/seed accounts — never surface the
  // literal "Invalid Date" string that Date().toLocaleDateString() produces in that case.
  const joinedDate = creator.createdAt ? new Date(creator.createdAt) : null;
  const joined =
    joinedDate && !Number.isNaN(joinedDate.getTime())
      ? joinedDate.toLocaleDateString("en-US", { month: "long", year: "numeric" })
      : "—";

  const profileSchema = {
    "@context": "https://schema.org", "@type": "ProfilePage",
    mainEntity: {
      "@type": "Person", name: creator.displayName, alternateName: creator.handle,
      url: SITE_URL + "/creator/" + encodeURIComponent(creator.handle || handle),
      description: String(creator.bio || "").slice(0, 300),
      ...(creator.photoURL ? { image: creator.photoURL } : {}),
      creator: works.slice(0, 40).map(w => ({
        "@type": "CreativeWork", name: w.title,
        url: SITE_URL + (w.format === "prose" ? "/story/" : "/manga/") + encodeURIComponent(w.id),
      })),
    },
  };
  return (
    <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(profileSchema).replace(/</g, "\\u003c") }} />
    <BlockedContentGate targetUid={creator.uid} targetLabel={creator.handle ?? creator.displayName}>
    <ProfileVisitRecorder profileUid={creator.uid} />
    <div className="relative">
      <div
        className="relative h-44 w-full overflow-hidden bg-bg2 sm:h-auto sm:aspect-[3/1] sm:max-h-80" data-testid="profile-cover"
        style={getCoverBackgroundStyle(creator.coverStyle, creator.coverPhotoURL)}
      >
        <div className="kente-bar absolute inset-x-0 top-0" />
      </div>

      <div className="mx-auto w-full min-w-0 max-w-5xl px-3 pb-16 sm:px-6">
        <div className="relative z-10 -mt-10 flex min-w-0 flex-col items-start gap-3 sm:-mt-16 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
          <div className="flex min-w-0 items-end gap-3 sm:gap-4">
            <AvatarLightbox
              uid={creator.uid}
              photoURL={creator.photoURL}
              displayName={creator.displayName}
              size={80}
              className="border-4 border-bg font-cinzel text-2xl"
            />

            <div className="min-w-0 flex-1 pb-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h1 className="min-w-0 break-words font-cinzel text-xl leading-snug text-text sm:text-2xl"><FlairName uid={creator.uid} crown={false}>{creator.displayName}</FlairName></h1>
                <VerificationBadge user={creator} size={20} />
                <PlatinumBadge isPlatinum={creator.isPlatinum} className="h-5 w-5" />
            <ObaPresence uid={creator.uid} name={creator.displayName} photoURL={creator.photoURL} />
                <BirthdayBadge birthday={creator.birthday} size={20} />
              </div>
              {creator.handle && <p className="break-all font-noto text-sm text-muted">@{creator.handle}</p>}
              {creator.isPlatinum && creator.platinumTagline && (
                <p className="mt-0.5 font-noto text-xs font-semibold text-plat2">{creator.platinumTagline}</p>
              )}
              {creator.foundingCreator && (
                <span className="badge-plat mt-2 inline-flex">
                  <Sparkles className="h-3 w-3" /> Founding Creator
                </span>
              )}
            </div>
          </div>

          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
            <FollowButton targetUid={creator.uid} initialFollowerCount={followerCount} />
            <MessageButton targetUid={creator.uid} />
            {creator.merchUrl && (
              <a href={creator.merchUrl} target="_blank" rel="noopener noreferrer" className="btn-ghost">
                🛍 Shop Merch
              </a>
            )}
            <ProfileGiftButton uid={creator.uid} name={creator.displayName} photoURL={creator.photoURL} />
            <TipCreatorButton
              creatorId={creator.uid}
              creatorName={creator.displayName}
              label="Send a Tip 🪙"
            />
            <ReportButton targetType="user" targetId={creator.uid} targetUserId={creator.uid} compact />
            <BlockButton targetUid={creator.uid} targetLabel={creator.handle ?? creator.displayName} compact />
          </div>
        </div>

        <div className="mt-6 max-w-md">
          <CurrentlyReadingCard target={creator} />
        </div>
        <GiftWall uid={creator.uid} />

        {creator.spotifyConnected && creator.showNowPlaying !== false && (
          <div className="mt-6 max-w-md">
            <NowPlayingCard uid={creator.uid} />
          </div>
        )}

        <CreatorProfileTabs
          creator={creator}
          works={works}
          posts={posts}
          totalReads={totalReads}
          followerCount={followerCount}
          joined={joined}
        />
      </div>
    </div>
    </BlockedContentGate>
    </>
  );
}

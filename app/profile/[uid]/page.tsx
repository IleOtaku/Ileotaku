import type { Metadata } from "next";
import { hasPlatinumPerks, obaActiveNow } from "@/lib/oba";
import MembershipBadge from "@/components/oba/MembershipBadge";
import { SITE_URL } from "@/lib/server/publicSeo";
import { notFound } from "next/navigation";
import { Calendar, Sparkles, Users2 } from "lucide-react";
import BlockButton from "@/components/social/BlockButton";
import BlockedContentGate from "@/components/social/BlockedContentGate";
import CurrentlyReadingCard from "@/components/social/CurrentlyReadingCard";
import FollowButton from "@/components/social/FollowButton";
import MessageButton from "@/components/social/MessageButton";
import ProfileGiftButton from "@/components/gifts/ProfileGiftButton";
import GiftWall from "@/components/gifts/GiftWall";
import ProfileSeriesShelf from "@/components/feed/ProfileSeriesShelf";
import ProfileVisitRecorder from "@/components/social/ProfileVisitRecorder";
import ReportButton from "@/components/social/ReportButton";
import NowPlayingCard from "@/components/spotify/NowPlayingCard";
import { getCoverBackgroundStyle } from "@/lib/coverStyles";
import AvatarLightbox from "@/components/ui/AvatarLightbox";
import { PlatinumBadge } from "@/components/ui/Badges";
import { BirthdayBadge } from "@/components/ui/BirthdayBadge";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import { formatBirthday } from "@/lib/birthday";
import { getUserProfile } from "@/lib/firestore";
import type { UserProfile } from "@/types";
import { FlairName } from "@/components/oba/FlairName";
import ObaPresence from "@/components/oba/ObaPresence";

interface PublicProfilePageProps {
  params: Promise<{ uid: string }>;
}

/** Same defensive pattern as /creator/[handle]: a read failure (rules not deployed, a
 * transient outage) degrades to not-found rather than crashing this public page. */
async function safeGetUserProfile(uid: string): Promise<UserProfile | null> {
  try {
    return await getUserProfile(uid);
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: PublicProfilePageProps): Promise<Metadata> {
  const { uid } = await params;
  const profile = await safeGetUserProfile(uid);
  if (!profile) return { title: "Profile", robots: { index: false, follow: false } };
  const title = `${profile.displayName} | Reader profile`;
  const description = String(profile.bio || `Meet ${profile.displayName} and explore the ÍléOtaku reader community.`).slice(0, 280);
  const canonical = SITE_URL + "/profile/" + encodeURIComponent(uid);
  return {
    title, description, alternates: { canonical },
    openGraph: { type: "profile", title, description, url: canonical,
      images: profile.photoURL ? [{ url: profile.photoURL, alt: profile.displayName }] : [] },
    twitter: { card: "summary", title, description },
    robots: { index: true, follow: true },
  };
}

/** Public profile for a non-creator reader — found via search or a Follow list. Creator
 * accounts have a richer page at /creator/[handle]; this covers everyone else. */
export default async function PublicProfilePage({ params }: PublicProfilePageProps) {
  const { uid } = await params;
  const profile = await safeGetUserProfile(uid);
  if (!profile) {
    notFound();
  }

  const followerCount = profile.followers?.length ?? 0;
  const followingCount = profile.following?.length ?? 0;
  const joined = new Date(profile.createdAt);
  const joinedLabel = Number.isNaN(joined.getTime())
    ? "—"
    : joined.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  return (
    <BlockedContentGate targetUid={profile.uid} targetLabel={profile.handle ?? profile.displayName}>
    <ProfileVisitRecorder profileUid={profile.uid} />
    <div className="relative">
      <div
        className="relative h-40 w-full overflow-hidden bg-bg2 sm:h-auto sm:aspect-[3/1] sm:max-h-64" data-testid="profile-cover"
        style={getCoverBackgroundStyle(profile.coverStyle, profile.coverPhotoURL)}
      >
        <div className="kente-bar absolute inset-x-0 top-0" />
      </div>

      <div className="relative z-10 mx-auto -mt-10 w-full min-w-0 max-w-3xl px-3 pb-16 sm:-mt-12 sm:px-6">
      <div className="flex min-w-0 flex-col items-center gap-3 text-center sm:flex-row sm:items-end sm:gap-4 sm:text-left">
        <AvatarLightbox
          uid={profile.uid}
          photoURL={profile.photoURL}
          displayName={profile.displayName}
          size={80}
          className="border-4 border-bg font-cinzel text-2xl"
        />

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center justify-center gap-2 sm:justify-start">
            <h1 className="min-w-0 break-words font-cinzel text-xl leading-tight text-text sm:text-2xl"><FlairName uid={profile.uid} crown={false}>{profile.displayName}</FlairName></h1>
            <VerificationBadge user={profile} size={20} />
            <PlatinumBadge isPlatinum={profile.isPlatinum && !obaActiveNow(profile)} className="h-5 w-5" />
            <ObaPresence uid={profile.uid} name={profile.displayName} photoURL={profile.photoURL} />
            <MembershipBadge profile={profile} />
            <BirthdayBadge birthday={profile.birthday} size={20} />
          </div>
          {profile.handle && <p className="font-noto text-sm text-muted">@{profile.handle}</p>}
          {hasPlatinumPerks(profile) && profile.platinumTagline && (
            <p className="mt-0.5 font-noto text-xs font-semibold text-plat2">{profile.platinumTagline}</p>
          )}
          {profile.foundingCreator && (
            <span className="badge-plat mt-2 inline-flex">
              <Sparkles className="h-3 w-3" /> Founding Creator
            </span>
          )}
        </div>

        <div className="flex w-full min-w-0 flex-wrap items-center justify-center gap-2 sm:w-auto">
          <FollowButton targetUid={profile.uid} initialFollowerCount={followerCount} hideCount />
          <MessageButton targetUid={profile.uid} />
          <ProfileGiftButton uid={profile.uid} name={profile.displayName} photoURL={profile.photoURL} />
          <ReportButton targetType="user" targetId={profile.uid} targetUserId={profile.uid} compact />
          <BlockButton targetUid={profile.uid} targetLabel={profile.handle ?? profile.displayName} compact />
        </div>
      </div>

      {profile.bio && (
        <p className="mt-6 max-w-2xl whitespace-pre-wrap break-words text-center font-noto text-sm leading-relaxed text-muted sm:text-left">
          {profile.bio}
        </p>
      )}
      {formatBirthday(profile.birthday) && (
        <p className="mt-2 text-center font-noto text-sm text-muted sm:text-left">
          🎂 Birthday: {formatBirthday(profile.birthday)}
        </p>
      )}

      <div className="mt-6">
        <CurrentlyReadingCard target={profile} />
      </div>

      {profile.spotifyConnected && profile.showNowPlaying !== false && (
        <div className="mt-6">
          <NowPlayingCard uid={profile.uid} />
        </div>
      )}

      <div className="mt-8 grid grid-cols-2 gap-2 border-y border-bg4 py-6 text-center min-[420px]:grid-cols-3 sm:grid-cols-5 sm:gap-4">
        <div>
          <p className="font-cinzel text-lg text-text">{(profile.chaptersRead ?? 0).toLocaleString()}</p>
          <p className="font-noto text-xs text-muted">Chapters Read</p>
        </div>
        <div>
          <p className="font-cinzel text-lg text-text">{followerCount.toLocaleString()}</p>
          <p className="font-noto text-xs text-muted">Followers</p>
        </div>
        <div>
          <p className="font-cinzel text-lg text-text">{followingCount.toLocaleString()}</p>
          <p className="font-noto text-xs text-muted">Following</p>
        </div>
        <div>
          <p className="font-cinzel text-lg text-text">{(profile.readingList?.length ?? 0).toLocaleString()}</p>
          <p className="font-noto text-xs text-muted">Titles Tracked</p>
        </div>
        <div>
          <p className="flex items-center justify-center gap-1 font-cinzel text-lg text-text">
            <Calendar className="h-4 w-4 text-gold" />
          </p>
          <p className="font-noto text-xs text-muted">Joined {joinedLabel}</p>
        </div>
      </div>

      <ProfileSeriesShelf uid={profile.uid} />

      <GiftWall uid={profile.uid} />

      <div className="mt-8 flex items-center justify-center gap-2 font-noto text-xs text-muted sm:justify-start">
        <Users2 className="h-4 w-4" />
        {profile.isCreator
          ? "This reader is also a published creator — see their series on their creator page."
          : "A reader on ÍléOtaku."}
      </div>
      </div>
    </div>
    </BlockedContentGate>
  );
}

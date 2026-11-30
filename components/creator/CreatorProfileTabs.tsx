"use client";

import { useEffect, useState } from "react";
import { AtSign, Calendar, Eye, Globe, MapPin, Sparkles, Users2 } from "lucide-react";
import CreatorPostsViewer from "@/components/creator/CreatorPostsViewer";
import PostGridCard from "@/components/creator/PostGridCard";
import PublishedWorkCard from "@/components/creator/PublishedWorkCard";
import FollowListModal from "@/components/social/FollowListModal";
import { EmptyState, Tabs } from "@/components/ui";
import { formatBirthday } from "@/lib/birthday";
import { getRepostsByUser } from "@/lib/creatorFeed";
import type { CreatorPost, PublishedSeries, UserProfile } from "@/types";

type ProfileTab = "posts" | "reposts" | "works" | "about";

export interface CreatorProfileTabsProps {
  creator: UserProfile;
  works: PublishedSeries[];
  posts: CreatorPost[];
  totalReads: number;
  followerCount: number;
  joined: string;
}

/** Tab bar below a public creator profile's header: Posts (default) / Works / About. */
export default function CreatorProfileTabs({
  creator,
  works,
  posts,
  totalReads,
  followerCount,
  joined,
}: CreatorProfileTabsProps) {
  const [tab, setTab] = useState<ProfileTab>("posts");
  // Beta feedback: "The post section on user's profile should just be small cards... Tapping one
  // would open the post with a back arrow button top left."
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  // TikTok's Reposts tab: loaded the first time it's opened.
  const [reposts, setReposts] = useState<CreatorPost[] | null>(null);
  const [repostViewerIndex, setRepostViewerIndex] = useState<number | null>(null);
  useEffect(() => {
    if (tab !== "reposts" || reposts !== null) return;
    let active = true;
    void getRepostsByUser(creator.uid).then((list) => active && setReposts(list));
    return () => { active = false; };
  }, [tab, reposts, creator.uid]);
  // Beta feedback: "We should be able to see people's followers and their following when we
  // search others profiles" — this tab previously only showed a follower COUNT, with no way to
  // open the list (ProfileClient's own-profile view already had this via the same FollowListModal).
  const [followersOpen, setFollowersOpen] = useState(false);
  const [followingOpen, setFollowingOpen] = useState(false);
  // `works` is already the creator's PUBLISHED catalog (queried from publishedSeries — pending
  // and rejected creatorWorks never reach this component at all), so no status filter is needed
  // here the way the old creatorWorks-backed version required.
  const published = works;
  const social = creator.socialLinks;
  // Missing Features sprint, Part 10 — pinned posts sort first, each carrying a 📌 badge; the
  // sort is stable within each group so pinned/unpinned each keep their own original order.
  const pinnedIds = creator.pinnedPosts ?? [];
  const orderedPosts = [...posts].sort((a, b) => Number(pinnedIds.includes(b.id)) - Number(pinnedIds.includes(a.id)));
  const pinnedCount = orderedPosts.filter((p) => pinnedIds.includes(p.id)).length;

  return (
    <div className="mt-10">
      <Tabs
        tabs={[
          { label: "Posts", value: "posts" },
          { label: "Reposts", value: "reposts" },
          { label: "Works", value: "works" },
          { label: "About", value: "about" },
        ]}
        value={tab}
        onChange={(v) => setTab(v as ProfileTab)}
      />

      <div className="mt-6">
        {tab === "posts" &&
          (posts.length === 0 ? (
            <EmptyState
              title="No posts yet"
              description={`${creator.displayName} hasn't shared an update yet — check back soon.`}
            />
          ) : (
            // Beta feedback bug: "3 column grid on mobile too (like Instagram/TikTok profile
            // grid)." Already 3 columns at every width — tightened the gap to match that
            // reference (Instagram/TikTok grids sit edge-to-edge, not with visible breathing room
            // between cells).
            <div className="mx-auto max-w-2xl">
              {pinnedCount > 0 && (
                <p className="mb-1.5 px-0.5 font-syne text-xs font-semibold text-muted">📌 Pinned</p>
              )}
              <div className="grid min-w-0 grid-cols-3 gap-0.5">
                {orderedPosts.map((post, i) => (
                  <PostGridCard key={post.id} post={post} pinned={pinnedIds.includes(post.id)} onClick={() => setViewerIndex(i)} />
                ))}
              </div>
            </div>
          ))}

        {tab === "reposts" &&
          (reposts === null ? (
            <div className="mx-auto grid max-w-2xl grid-cols-3 gap-0.5">
              {Array.from({ length: 6 }, (_, i) => <div key={i} className="aspect-[3/4] animate-pulse bg-bg3" />)}
            </div>
          ) : reposts.length === 0 ? (
            <EmptyState title="No reposts yet" description={`Posts ${creator.displayName} reposts will show up here.`} />
          ) : (
            <div className="mx-auto grid max-w-2xl min-w-0 grid-cols-3 gap-0.5">
              {reposts.map((post, i) => (
                <PostGridCard key={post.id} post={post} onClick={() => setRepostViewerIndex(i)} />
              ))}
            </div>
          ))}

        {tab === "works" &&
          (published.length === 0 ? (
            <EmptyState
              title="Nothing published yet"
              description="This creator hasn't released a series yet — check back soon."
            />
          ) : (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {published.map((work) => (
                <PublishedWorkCard key={work.id} work={work} />
              ))}
            </div>
          ))}

        {tab === "about" && (
          <div className="mx-auto flex w-full min-w-0 max-w-xl flex-col gap-6">
            {creator.bio && <p className="font-noto text-sm leading-relaxed text-muted">{creator.bio}</p>}

            <div className="grid min-w-0 grid-cols-2 gap-2 rounded-2xl border border-bg4 bg-bg2 p-3 min-[420px]:grid-cols-3 sm:gap-4 sm:p-5 lg:grid-cols-5">
              <div>
                <Eye className="h-4 w-4 text-gold" />
                <p className="mt-2 font-cinzel text-lg text-text">{totalReads.toLocaleString()}</p>
                <p className="font-noto text-xs text-muted">Total Reads</p>
              </div>
              <div>
                <Sparkles className="h-4 w-4 text-gold" />
                <p className="mt-2 font-cinzel text-lg text-text">{published.length}</p>
                <p className="font-noto text-xs text-muted">Works Published</p>
              </div>
              <button type="button" onClick={() => setFollowersOpen(true)} className="text-left">
                <Users2 className="h-4 w-4 text-gold" />
                <p className="mt-2 font-cinzel text-lg text-text">{followerCount.toLocaleString()}</p>
                <p className="font-noto text-xs text-muted underline-offset-2 hover:underline">Followers</p>
              </button>
              <button type="button" onClick={() => setFollowingOpen(true)} className="text-left">
                <Users2 className="h-4 w-4 text-gold" />
                <p className="mt-2 font-cinzel text-lg text-text">{(creator.following?.length ?? 0).toLocaleString()}</p>
                <p className="font-noto text-xs text-muted underline-offset-2 hover:underline">Following</p>
              </button>
              <div>
                <Calendar className="h-4 w-4 text-gold" />
                <p className="mt-2 font-cinzel text-lg text-text">{joined}</p>
                <p className="font-noto text-xs text-muted">Joined</p>
              </div>
            </div>

            {(creator.country || formatBirthday(creator.birthday) || social?.twitter || social?.instagram || social?.website) && (
              <div className="flex flex-col gap-3 rounded-2xl border border-bg4 bg-bg2 p-5">
                {creator.country && (
                  <div className="flex items-center gap-2 font-noto text-sm text-text">
                    <MapPin className="h-4 w-4 text-muted" /> {creator.country}
                  </div>
                )}
                {formatBirthday(creator.birthday) && (
                  <div className="flex items-center gap-2 font-noto text-sm text-text">
                    🎂 Birthday: {formatBirthday(creator.birthday)}
                  </div>
                )}
                {social?.twitter && (
                  <a
                    href={`https://x.com/${social.twitter.replace(/^@/, "")}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2 font-noto text-sm text-text hover:text-gold"
                  >
                    <AtSign className="h-4 w-4 text-muted" /> {social.twitter.replace(/^@/, "")} on X
                  </a>
                )}
                {social?.instagram && (
                  <a
                    href={`https://instagram.com/${social.instagram.replace(/^@/, "")}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2 font-noto text-sm text-text hover:text-gold"
                  >
                    <AtSign className="h-4 w-4 text-muted" /> {social.instagram.replace(/^@/, "")} on Instagram
                  </a>
                )}
                {social?.website && (
                  <a
                    href={social.website}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2 font-noto text-sm text-text hover:text-gold"
                  >
                    <Globe className="h-4 w-4 text-muted" /> {social.website.replace(/^https?:\/\//, "")}
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {viewerIndex !== null && (
        <CreatorPostsViewer posts={orderedPosts} startIndex={viewerIndex} onClose={() => setViewerIndex(null)} />
      )}
      {repostViewerIndex !== null && reposts && (
        <CreatorPostsViewer posts={reposts} startIndex={repostViewerIndex} title={`${creator.displayName}'s reposts`} onClose={() => setRepostViewerIndex(null)} />
      )}

      <FollowListModal
        open={followersOpen}
        onClose={() => setFollowersOpen(false)}
        title="Followers"
        uid={creator.uid}
        mode="followers"
      />
      <FollowListModal
        open={followingOpen}
        onClose={() => setFollowingOpen(false)}
        title="Following"
        uid={creator.uid}
        mode="following"
      />
    </div>
  );
}

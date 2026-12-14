import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import { getVideoThumbnail, uploadVideo } from "./cloudinary";
import { logError } from "./errorLogger";
import { auth, db } from "./firebase";
import { getUserProfile, updateLastActive } from "./firestore";
import { createNotification } from "./notifications";
import { audioUrlFromVideo, incrementSoundUsage, saveSoundFromVideo } from "./sounds";
import { authenticatedJson } from "./apiClient";
import { postSearchTokens } from "./feedSearch";
import { bumpTagPostCounts } from "./tags";
import { NotificationType, type CreatorPost, type CreatorPostType, type EditingApp, type FeedComment, type Sound, type UserProfile } from "@/types";

import { getFeedInterests, getSeenPostIds, markPostSeen } from "./feedPreferences";

const FEED = "creatorFeed";

/** Whether an author's role permits their posts to enter the algorithmic For You feed at all.
 * Only accounts that can post to the feed in the first place (Creator or Publisher — see
 * PostComposer's own `canPost` gate) are ever eligible; a banned or suspended account is
 * excluded even though it can't reach the composer today, as a defensive backstop against a
 * future entry point (e.g. a scheduled post) publishing on its behalf. Platinum status is
 * intentionally NOT a gate here — every eligible creator's posts compete in For You on equal
 * footing; `isPlatinum` only ever affects ranking indirectly, via the badges already denormalized
 * onto the post. */
export function getForYouEligibility(profile: Pick<UserProfile, "isCreator" | "isPublisher" | "isBanned">): boolean {
  // Beta feedback: "everyone can post on feed, just know what to do with the algorithm." Every non-banned
  // poster's content is now IN the For You pool; lib/server/feedRanker.ts decides how far each post travels
  // (an unverified post mostly stays with its followers), so eligibility no longer needs a creator role.
  return profile.isBanned !== true;
}

/** Firestore's `in` operator caps at 30 comparison values — following lists longer than that
 * are truncated to the 30 most-recently-followed creators for the Following feed query. */
const MAX_IN_CLAUSE = 30;

export interface CreatorPostBadges {
  isVerified?: boolean;
  isPlatinum?: boolean;
  isFoundingCreator?: boolean;
  /** Denormalized alongside isVerified so components/ui/VerificationBadge.tsx can pick the
   * right tier/color on a feed post too, same as everywhere else it renders. */
  isPublisher?: boolean;
  isFounder?: boolean;
  /** 5-tier verification overhaul: verifiedType is authoritative going forward; isAdmin denormalized
   * alongside it so getVerificationBadge can render the admin tier on a post too. */
  verifiedType?: "creator" | "publisher" | null;
  isAdmin?: boolean;
  /** Beta feedback: creator-side "disable downloads" toggle, denormalized at post time so
   * FeedShareSheet can hide its Download button without a per-post profile lookup. */
  disableDownloads?: boolean;
  /** Beta feedback: a birthday feature — see CreatorPost.authorBirthday's own doc comment. */
  birthday?: string | null;
}

export interface FeedPage {
  posts: CreatorPost[];
  /** Cursor for the next getPosts()/getFollowingFeed()/getForYouFeed() call, or null once the
   * feed is exhausted. */
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  /** Set by getForYouFeed only: true once the whole candidate pool has been read. A For You page can come back
   * SHORT without being the last one (the reach algorithm filters per viewer), so "fewer posts than a page"
   * can't be used to decide there's no more — this says so directly. */
  exhausted?: boolean;
}

/** Defaults applied to every document read back out of Firestore, so posts written before this
 * sprint (which have none of these fields) still satisfy CreatorPost's now-required shape
 * instead of leaving `undefined` to leak into scoring math, boost-tier lookups, etc. */
const POST_DEFAULTS = {
  mediaType: "none" as const,
  isDraft: false,
  boostLevel: 0 as const,
  forYouScore: 0,
  viewCount: 0,
  watchTime: 0,
  forYouEligible: false,
};

function toPost(d: QueryDocumentSnapshot<DocumentData>): CreatorPost {
  const data = d.data();
  const safeCount = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
  return {
    ...POST_DEFAULTS,
    ...data,
    id: d.id,
    // The raw document used to be spread AFTER these fallbacks, overwriting the normalized
    // values with stale zeroes. Prefer the highest valid legacy/current count until old fields
    // have naturally aged out.
    viewCount: Math.max(safeCount(data.viewCount), safeCount(data.views)),
    profileVisitsFromPost: Math.max(
      safeCount(data.profileVisitsFromPost),
      safeCount(data.profileVisits)
    ),
  } as CreatorPost;
}

/* ---------------------------- Boost economy ---------------------------- */

export { BOOST_TIERS } from "./boostConfig";
export type { BoostTierConfig } from "./boostConfig";

/* ---------------------------- Resolution tiers ---------------------------- */

/**
 * Master sprint Part A: every resolution is FREE for everyone. These used to be
 * IMAGE_RESOLUTION_COSTS/VIDEO_RESOLUTION_COSTS coin-price tables, charged per post by a
 * chargeForResolution() the composer called right before createPost() — all of that is gone
 * rather than zeroed out, so there's no dormant pricing path left to accidentally re-enable.
 * What remains is purely the ordered tier list the picker renders.
 *
 * `TransactionCategory`'s "resolution" value is deliberately KEPT in types/index.ts: coin ledgers
 * already contain historical entries under that category, and the Finance dashboard still has to
 * be able to read them back.
 */
export const IMAGE_RESOLUTION_TIERS: NonNullable<CreatorPost["imageResolution"]>[] = [
  "standard",
  "hd",
  "2k",
  "4k",
];

export const VIDEO_RESOLUTION_TIERS: NonNullable<CreatorPost["videoResolution"]>[] = [
  "480p",
  "720p",
  "1080p",
  "2k",
  "4k",
];

/* ---------------------------- For You scoring ---------------------------- */


/* ---------------------------- Video upload ---------------------------- */

const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100MB
const ALLOWED_VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];

export interface UploadedVideo {
  url: string;
  posterUrl: string;
  coverUrl?: string;
  /** Seconds. */
  duration: number;
  /** Shortest dimension, for honest native-resolution selection on portrait and landscape clips. */
  sourceShortEdge?: number;
  /** Cloudinary public_id — threaded through to createPost so it can derive this video's
   * audio-only URL for saveSoundFromVideo. */
  publicId: string;
}

/** Reads a video file's duration client-side by loading it into an off-DOM <video> — there's no
 * server here to probe it. Used to be paired with a canvas-captured poster frame too, but
 * Cloudinary auto-generates a poster for any uploaded video (see getVideoThumbnail() in
 * lib/cloudinary.ts), so that manual capture-and-separately-upload step is gone; one upload now
 * produces both the video and its poster. Mirrors lib/sounds.ts's probeDuration for the same
 * "no server-side media pipeline" reason. */
function probeVideoMetadata(file: File): Promise<{ duration: number; sourceShortEdge: number }> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    const url = URL.createObjectURL(file);
    const cleanup = () => URL.revokeObjectURL(url);
    video.addEventListener("loadedmetadata", () => {
      cleanup();
      resolve({ duration: Number.isFinite(video.duration) ? Math.round(video.duration) : 0, sourceShortEdge: Math.min(video.videoWidth, video.videoHeight) });
    });
    video.addEventListener("error", () => {
      cleanup();
      resolve({ duration: 0, sourceShortEdge: 0 });
    });
    video.src = url;
  });
}

/** Uploads a video (MP4/WebM/MOV, ≤100MB) to Cloudinary under feed/videos/{uid}/ and returns its
 * secure_url, an auto-generated poster thumbnail url, and the probed duration. Real upload
 * progress (not a simulated ramp — Cloudinary's upload can take a while for a 100MB file, and
 * XMLHttpRequest's upload.onprogress reports actual bytes transferred) flows straight through
 * from lib/cloudinary.ts's uploadVideo(). */
export async function uploadPostVideo(
  uid: string,
  file: File,
  onProgress?: (progress: number) => void
): Promise<UploadedVideo> {
  if (!ALLOWED_VIDEO_TYPES.includes(file.type)) {
    throw new Error("Only MP4, WebM, or MOV videos are supported.");
  }
  if (file.size > MAX_VIDEO_BYTES) {
    throw new Error("Videos must be under 100MB.");
  }

  const [metadata, { secureUrl, publicId }] = await Promise.all([
    probeVideoMetadata(file),
    uploadVideo(file, `feed/videos/${uid}`, onProgress),
  ]);

  return { url: secureUrl, posterUrl: getVideoThumbnail(secureUrl), ...metadata, publicId };
}

/* ---------------------------- Create / read ---------------------------- */

export interface CreatePostInput {
  uid: string;
  displayName: string;
  photoURL?: string;
  handle?: string;
  content: string;
  type: CreatorPostType;
  badges?: CreatorPostBadges;
  sound?: Sound | null;
  soundStartSec?: number;
  soundEndSec?: number;
  attachments?: string[];
  imageResolution?: CreatorPost["imageResolution"];
  videoUrl?: string;
  videoPosterUrl?: string;
  videoCoverUrl?: string;
  videoDuration?: number;
  videoSourceShortEdge?: number;
  videoResolution?: CreatorPost["videoResolution"];
  /** Cloudinary public_id of the uploaded video — needed to derive its audio-only URL for
   * saveSoundFromVideo (see createPost's own use of it below). */
  videoPublicId?: string;
  editingApp?: EditingApp | null;
  /** Whether the author's role permits this post to enter the algorithmic For You feed at all —
   * computed by the caller from the author's profile (see getForYouEligibility() below), since
   * createPost() itself has no reason to re-derive role logic from a bare uid. */
  forYouEligible: boolean;
  /** Missing Features sprint, Part 9 — `type: "poll"` only: 2-4 option labels, turned into full
   * PollOption entries (votes: 0, votedBy: []) here. */
  pollOptions?: string[];
  /** Missing Features sprint, Part 9 — `type: "poll"` only. */
  expiresAt?: string;
  /** Missing Features sprint, Part 13 — `type: "fanart"` only: the series this art is tagged to. */
  taggedSeriesId?: string;
  taggedSeriesTitle?: string;
  /** Duet/Stitch: the post this remixes. */
  remixOf?: import("@/types").RemixOf;
  /** "Made with AI": labelled, and a video goes into the AI Shorts tab. */
  aiGenerated?: boolean;
}

/** Beta feedback: "add profile tags (mentions) and hashtags to feed" — mentions already render
 * via MentionText (used on every feed card); hashtags had no equivalent. Lowercased and deduped
 * so "#Manga" and "#manga" collapse to the same tag getPostsByHashtag() can look up later, capped
 * at 10 since a caption is already capped at 500 chars and won't realistically carry more. */
function extractHashtags(text: string): string[] {
  const matches = text.match(/#(\w+)/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.slice(1).toLowerCase()))).slice(0, 10);
}

/** Asks the server to match a new video's sound against the library and known songs. Never
 * blocks or fails the post: the post simply keeps its "original sound" if this doesn't finish. */
export function identifyPostSound(postId: string): Promise<IdentifiedSound | null> {
  return authenticatedJson<IdentifiedSound>("/api/sounds/identify", { postId }).catch(() => null);
}
export interface IdentifiedSound {
  action: "attached" | "renamed" | "original" | "skipped";
  soundId: string;
  title?: string;
  artist?: string;
}

/** Publishes a new feed post. Content is hard-capped at 500 chars here too, as a server-of-truth
 * backstop behind the composer's own client-side limit. Badges are denormalized onto the post at
 * write-time (from the author's current profile) so the feed never needs a per-post profile
 * lookup just to render a verified/founding/platinum badge. */
export async function createPost(input: CreatePostInput): Promise<string> {
  const {
    uid,
    displayName,
    photoURL,
    handle,
    content,
    type,
    badges = {},
    sound,
    soundStartSec,
    soundEndSec,
    attachments = [],
    imageResolution,
    videoUrl,
    videoPosterUrl,
    videoCoverUrl,
    videoDuration,
    videoSourceShortEdge,
    videoResolution,
    videoPublicId,
    editingApp,
    forYouEligible,
    pollOptions,
    expiresAt,
    taggedSeriesId,
    taggedSeriesTitle,
    remixOf,
    aiGenerated,
  } = input;

  const mediaType: CreatorPost["mediaType"] = videoUrl
    ? "video"
    : attachments.length > 1
      ? "images"
      : attachments.length === 1
        ? "image"
        : "none";

  const createdAt = new Date().toISOString();
  const isVerified = badges.isVerified ?? false;
  const isPlatinum = badges.isPlatinum ?? false;
  const isFoundingCreator = badges.isFoundingCreator ?? false;
  const isFounder = badges.isFounder ?? false;
  const verifiedType = badges.verifiedType ?? null;
  const isAdmin = badges.isAdmin ?? false;
  try {
    const ref = await addDoc(collection(db, FEED), {
      uid,
      displayName,
      ...(photoURL ? { photoURL } : {}),
      ...(handle ? { handle } : {}),
      content: content.trim().slice(0, 500),
      hashtags: extractHashtags(content),
      // Feed search candidates (lib/feedSearch.ts); results are re-scored against the real text.
      searchTokens: postSearchTokens({
        content: content.trim().slice(0, 500), hashtags: extractHashtags(content), handle, displayName,
        soundTitle: sound?.title ?? (videoUrl ? `original sound ${handle ?? displayName}` : ""), soundArtist: sound?.artist,
        taggedSeriesTitle,
      }),
      type,
      attachments: attachments.slice(0, 4),
      likes: [],
      commentCount: 0,
      isVerified,
      isPlatinum,
      isFoundingCreator,
      isPublisher: badges.isPublisher ?? false,
      isFounder,
      verifiedType,
      isAdmin,
      disableDownloads: badges.disableDownloads ?? false,
      authorBirthday: badges.birthday ?? null,
      ...(sound
        ? {
            soundId: sound.id,
            soundUrl: sound.url,
            soundTitle: sound.title,
            soundSource: sound.source,
            ...(sound.artist ? { soundArtist: sound.artist } : {}),
            ...(sound.albumArt ? { soundArt: sound.albumArt } : {}),
            ...(sound.spotifyTrackId ? { soundSpotifyId: sound.spotifyTrackId } : {}),
            ...(Number.isFinite(soundStartSec) && soundStartSec! >= 0 ? { soundStartSec } : {}),
            ...(Number.isFinite(soundEndSec) && soundEndSec! > (soundStartSec ?? 0) ? { soundEndSec } : {}),
            ...(sound.duration != null ? { soundDuration: sound.duration } : {}),
          }
        : {}),
      mediaType,
      ...(imageResolution ? { imageResolution } : {}),
      ...(videoUrl
        ? {
            videoUrl,
            ...(videoPosterUrl ? { videoPosterUrl } : {}),
            ...(videoCoverUrl ? { videoCoverUrl } : {}),
            ...(videoDuration !== undefined ? { videoDuration } : {}),
            ...(videoSourceShortEdge ? { videoSourceShortEdge } : {}),
            ...(videoResolution ? { videoResolution } : {}),
          }
        : {}),
      ...(editingApp !== undefined ? { editingApp } : {}),
      ...(pollOptions && pollOptions.length > 0
        ? { options: pollOptions.map((text) => ({ text: text.trim().slice(0, 80), votes: 0, votedBy: [] })) }
        : {}),
      ...(expiresAt ? { expiresAt } : {}),
      ...(taggedSeriesId ? { taggedSeriesId, taggedSeriesTitle: taggedSeriesTitle ?? "" } : {}),
      ...(remixOf ? { remixOf: { type: remixOf.type, postId: remixOf.postId, uid: remixOf.uid, handle: remixOf.handle ?? null } } : {}),
      ...(aiGenerated ? { aiGenerated: true } : {}),
      isDraft: false,
      boostLevel: 0,
      boostExpiresAt: null,
      // Ranking happens on the server at read time (lib/server/feedRanker.ts); kept at 0 for older readers.
      forYouScore: 0,
      viewCount: 0,
      watchTime: 0,
      forYouEligible,
      createdAt,
    });
    // Fire-and-forget — a missed usage-count bump shouldn't fail the post itself.
    if (sound) incrementSoundUsage(sound.id);
    const postHashtags = extractHashtags(content);
    if (postHashtags.length > 0) bumpTagPostCounts(postHashtags);

    // Beta feedback: "Auto-save audio from creator video uploads." A video post's own audio
    // automatically becomes a reusable Sound (discoverable via SoundPicker's "From Videos" tab)
    // UNLESS the creator explicitly attached a different sound of their own via the picker — an
    // explicit choice always wins, and no separate video-sound is created in that case.
    if (videoUrl && videoPublicId && !sound) {
      try {
        const videoSoundId = await saveSoundFromVideo(videoUrl, videoPublicId, uid, displayName, handle ?? uid, ref.id);
        await updateDoc(ref, {
          soundId: videoSoundId,
          soundUrl: audioUrlFromVideo(videoUrl),
          soundTitle: `Sound by @${handle ?? displayName}`,
          soundSource: "video_upload",
        });
        // TikTok's rule: if this audio already exists (someone posted it first, or it's a released
        // song), the server files the video under that sound instead. Runs in the background.
        identifyPostSound(ref.id);
      } catch (error) {
        await logError(error, { operation: "creatorFeed.createPost.autoSound", uid });
      }
    }

    await updateLastActive(uid);
    return ref.id;
  } catch (error) {
    await logError(error, { operation: "creatorFeed.createPost", uid });
    throw error;
  }
}

/** Paginated "For You" feed — every creator's posts, newest first. Pass the previous page's
 * `lastDoc` back in to fetch the next page. */
export async function getPosts(
  pageSize = 10,
  lastDoc: QueryDocumentSnapshot<DocumentData> | null = null
): Promise<FeedPage> {
  try {
    const q = lastDoc
      ? query(collection(db, FEED), orderBy("createdAt", "desc"), startAfter(lastDoc), limit(pageSize))
      : query(collection(db, FEED), orderBy("createdAt", "desc"), limit(pageSize));
    const snap = await getDocs(q);
    return {
      posts: snap.docs.map(toPost),
      lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
    };
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getPosts" });
    return { posts: [], lastDoc: null };
  }
}

/** Who is asking for For You. Ranking happens on the server; this only says what to leave out. */
export interface ForYouFeedContext {
  viewerUid?: string;
  /** Posts already on screen, so the next page continues instead of repeating. */
  excludeIds?: string[];
  /** Accounts the viewer has blocked. */
  blockedUids?: string[];
  /** "ai": the AI Shorts tab (lib/aiShorts.ts) instead of For You. */
  feed?: "ai";
  /** Kept for older callers; the server reads follows and followed tags itself. */
  followingIds?: string[];
  followedTags?: string[];
}

/** One page of the viewer's For You feed, ranked by the server (app/api/feed/for-you). Works signed
 * out. The device's own interest scores and recently seen posts go with the request so the ranking
 * can personalise without storing a browsing profile anywhere. `_lastDoc` is ignored: pages continue
 * by excluding what is already on screen. */
export async function getForYouFeed(
  pageSize = 10,
  _lastDoc: QueryDocumentSnapshot<DocumentData> | null = null,
  userContext?: ForYouFeedContext
): Promise<FeedPage> {
  try {
    const viewerUid = userContext?.viewerUid ?? auth.currentUser?.uid;
    const interests = getFeedInterests(viewerUid);
    const token = await auth.currentUser?.getIdToken().catch(() => undefined);
    const response = await fetch("/api/feed/for-you", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        pageSize,
        exclude: (userContext?.excludeIds ?? []).slice(-400),
        seen: getSeenPostIds(viewerUid),
        hiddenPosts: interests.hiddenPostIds,
        hiddenCreators: [...interests.hiddenCreators, ...(userContext?.blockedUids ?? [])].slice(-300),
        interests: { tags: interests.tags, creators: interests.creators },
        ...(userContext?.feed ? { feed: userContext.feed } : {}),
      }),
    });
    if (!response.ok) throw new Error(`For You feed responded ${response.status}`);
    const data = (await response.json()) as { posts?: CreatorPost[]; exhausted?: boolean };
    return { posts: data.posts ?? [], lastDoc: null, exhausted: data.exhausted ?? true };
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getForYouFeed" });
    return { posts: [], lastDoc: null, exhausted: true };
  }
}

/** Paginated "Following" feed — posts from only the given creator uids. Returns an empty page
 * immediately (no query) when the list is empty, since a `where("uid","in",[])` call is invalid. */
export async function getFollowingFeed(
  followingIds: string[],
  pageSize = 10,
  lastDoc: QueryDocumentSnapshot<DocumentData> | null = null
): Promise<FeedPage> {
  if (followingIds.length === 0) return { posts: [], lastDoc: null };
  const ids = followingIds.slice(0, MAX_IN_CLAUSE);
  try {
    const q = lastDoc
      ? query(
          collection(db, FEED),
          where("uid", "in", ids),
          orderBy("createdAt", "desc"),
          startAfter(lastDoc),
          limit(pageSize)
        )
      : query(collection(db, FEED), where("uid", "in", ids), orderBy("createdAt", "desc"), limit(pageSize));
    const snap = await getDocs(q);
    return {
      posts: snap.docs.map(toPost),
      lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
    };
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getFollowingFeed" });
    return { posts: [], lastDoc: null };
  }
}

/** Toggles `uid` in a post's `likes` array. Caller passes whether it's currently liked (the UI
 * already has this from the post it's rendering) rather than this function re-reading the doc.
 * Ranking reads likes at request time, so nothing else needs updating. */
export async function likePost(uid: string, postId: string, currentlyLiked: boolean): Promise<void> {
  try {
    const ref = doc(db, FEED, postId);
    const snap = await getDoc(ref);
    const current = snap.exists() ? toPost(snap as QueryDocumentSnapshot<DocumentData>) : null;
    await updateDoc(ref, { likes: currentlyLiked ? arrayRemove(uid) : arrayUnion(uid) });

    // Beta feedback: "Creators of a post should receive notifications as soon as a user likes...
    // their posts." Only on a fresh like (not an unlike), never for liking your own post, and
    // best-effort — a missed like notification shouldn't fail the like itself.
    if (!currentlyLiked && current && current.uid !== uid) {
      const liker = await getUserProfile(uid).catch(() => null);
      await createNotification(
        current.uid,
        NotificationType.POST_LIKE,
        "New like",
        `${liker?.displayName ?? "Someone"} liked your post.`,
        `/feed/${postId}`,
        liker?.photoURL
      ).catch(() => {});
    }
  } catch (error) {
    await logError(error, { operation: "creatorFeed.likePost", uid, postId });
    throw error;
  }
}

/** Casts/changes a vote through a server-authorized Firestore transaction.
 * The caller's uid and all vote tallies are decided by the server, not this client. */
export async function votePoll(postId: string, optionIndex: number, uid: string): Promise<void> {
  try {
    const current = auth.currentUser;
    if (!current || current.uid !== uid) throw new Error("Sign in to vote.");
    const token = await current.getIdToken();
    const res = await fetch("/api/feed/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ postId, optionIndex }),
    });
    const data = await res.json() as { message?: string; success?: boolean };
    if (!res.ok || !data.success) throw new Error(data.message ?? "Vote failed. Try again.");
  } catch (error) {
    await logError(error, { operation: "creatorFeed.votePoll", postId, optionIndex, uid });
    throw error;
  }
}

const MAX_PINNED_POSTS = 3;

/** Missing Features sprint, Part 10 — pins `postId` to the top of `uid`'s own profile, up to
 * MAX_PINNED_POSTS at once. Throws (rather than silently dropping the oldest) once already at the
 * cap, since the UI is expected to ask the creator which pinned post to remove first. */
/** Missing Features sprint, Part 13 — every fan art post tagged to `workId`, featured ones first
 * (each creator can only feature via featureFanArt, which is itself gated to that series' own
 * author server-side by firestore.rules — a post's `uid` field never grants that). */
export async function getFanArtForSeries(workId: string): Promise<CreatorPost[]> {
  try {
    const q = query(collection(db, FEED), where("taggedSeriesId", "==", workId), where("type", "==", "fanart"));
    const snap = await getDocs(q);
    return snap.docs
      .map(toPost)
      .filter((p) => !p.isDraft)
      .sort((a, b) => Number(!!b.isFeaturedFanArt) - Number(!!a.isFeaturedFanArt));
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getFanArtForSeries", workId });
    return [];
  }
}

/** Missing Features sprint, Part 13 — "Feature this fan art," offered only to the tagged series'
 * own creator. Notifies the fan artist once featured. */
export async function featureFanArt(postId: string, featuredBy: string): Promise<void> {
  try {
    const ref = doc(db, FEED, postId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const post = toPost(snap as QueryDocumentSnapshot<DocumentData>);
    await updateDoc(ref, { isFeaturedFanArt: true });
    if (post.uid !== featuredBy) {
      const featurer = await getUserProfile(featuredBy).catch(() => null);
      await createNotification(
        post.uid,
        NotificationType.ACHIEVEMENT_UNLOCKED,
        "Your fan art was featured! ⭐",
        `${featurer?.displayName ?? "The creator"} featured your fan art${post.taggedSeriesTitle ? ` for ${post.taggedSeriesTitle}` : ""}!`,
        `/feed/${postId}`
      ).catch(() => {});
    }
  } catch (error) {
    await logError(error, { operation: "creatorFeed.featureFanArt", postId, featuredBy });
    throw error;
  }
}

export async function pinPost(uid: string, postId: string): Promise<void> {
  const ref = doc(db, "users", uid);
  const snap = await getDoc(ref);
  const current: string[] = snap.data()?.pinnedPosts ?? [];
  if (current.includes(postId)) return;
  if (current.length >= MAX_PINNED_POSTS) {
    throw new Error(`You can only pin ${MAX_PINNED_POSTS} posts — unpin one first.`);
  }
  await updateDoc(ref, { pinnedPosts: [...current, postId] });
}

export async function unpinPost(uid: string, postId: string): Promise<void> {
  await updateDoc(doc(db, "users", uid), { pinnedPosts: arrayRemove(postId) });
}

/** Deletes a post. Firestore rules enforce that only the post's own author may do this — this
 * function doesn't re-check ownership client-side, it just relies on the UI only ever showing
 * the delete action on the signed-in user's own posts. */
export async function deletePost(uid: string, postId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, FEED, postId));
  } catch (error) {
    await logError(error, { operation: "creatorFeed.deletePost", uid, postId });
    throw error;
  }
}

/** Real-time listener on the newest page of the "For You" feed — powers new-post-appears-live
 * behavior. Pagination beyond this first page uses the one-shot getPosts()/getFollowingFeed()
 * instead, since a live listener per page would be needlessly expensive. */
export function subscribeToFeed(
  callback: (posts: CreatorPost[]) => void,
  pageSize = 10
): Unsubscribe {
  const q = query(collection(db, FEED), orderBy("createdAt", "desc"), limit(pageSize));
  return onSnapshot(
    q,
    (snap) => callback(snap.docs.map(toPost)),
    () => callback([])
  );
}

/** Fire-and-forget view counter — called once per viewer per post (the caller is responsible
 * for de-duping, e.g. once per browser session) to power the creator dashboard's per-post
 * analytics. Never throws into the UI; a missed view count isn't worth surfacing an error for. */
export async function incrementPostViews(postId: string): Promise<void> {
  await sendEngagement(postId, "view");
}

/** Fetches a single post by id — powers app/feed/[postId]'s shared-link view. Returns null both
 * when the post doesn't exist and when the read is denied (e.g. a signed-out visitor, since
 * creatorFeed read access requires being signed in), so the page can render one plain "not
 * found or sign in" state for either case. */
export async function getPost(postId: string): Promise<CreatorPost | null> {
  try {
    const snap = await getDoc(doc(db, FEED, postId));
    return snap.exists() ? toPost(snap as QueryDocumentSnapshot<DocumentData>) : null;
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getPost", postId });
    return null;
  }
}

/** Full posts for a list of ids (search results opening in the swipe viewer), in the given order. */
export async function getPostsByIds(ids: string[]): Promise<CreatorPost[]> {
  const snaps = await Promise.all(ids.slice(0, 60).map((id) => getDoc(doc(db, FEED, id)).catch(() => null)));
  return snaps.filter((s) => s?.exists()).map((s) => toPost(s as QueryDocumentSnapshot<DocumentData>));
}

/** Fetches every post by one creator, newest first — used by the creator dashboard's own Feed
 * tab and the public creator profile's Posts tab. Excludes drafts, since drafts live in a
 * separate per-user subcollection rather than this query's `creatorFeed` collection. */
export async function getPostsByCreator(uid: string): Promise<CreatorPost[]> {
  try {
    const q = query(collection(db, FEED), where("uid", "==", uid), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    return snap.docs.map(toPost);
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getPostsByCreator", uid });
    return [];
  }
}

/* ---------------------------- Admin ---------------------------- */

/** Beta feedback: "add ... hashtags to feed." Every non-draft post carrying `tag` (case-
 * insensitive — tags are stored lowercased by extractHashtags, and the caller here lowercases
 * too), newest first. A single array-contains filter needs no composite index, so this sorts
 * client-side rather than adding an orderBy the whole point of avoiding an index deploy skips —
 * capped generously rather than true-paginated, same trade-off getAllPostsForAdmin below makes,
 * since a single hashtag rarely has enough posts to matter. */
/** Public "top in this hashtag" order: engagement per hour of age, computed when read. */
function hashtagHotness(p: CreatorPost): number {
  const ageHours = Math.max(0, (Date.now() - new Date(p.createdAt).getTime()) / 3_600_000) || 0;
  return (p.likes.length + 2 * p.commentCount + 3 * (p.shareCount ?? 0) + 1) / Math.pow(ageHours + 2, 1.2);
}

export async function getPostsByHashtag(tag: string, cap = 60): Promise<CreatorPost[]> {
  try {
    const q = query(collection(db, FEED), where("hashtags", "array-contains", tag.toLowerCase()), limit(cap));
    const snap = await getDocs(q);
    return snap.docs
      .map(toPost)
      .filter((p) => !p.isDraft)
      .sort((a, b) => hashtagHotness(b) - hashtagHotness(a));
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getPostsByHashtag", tag });
    return [];
  }
}

/** Every post, newest first, capped generously rather than paginated — used only by the Super
 * Admin dashboard's Feed tab, whose table already scrolls and filters client-side rather than
 * needing true pagination the way the public feed does. */
export async function getAllPostsForAdmin(cap = 300): Promise<CreatorPost[]> {
  try {
    if (cap > 0) {
      const q = query(collection(db, FEED), orderBy("createdAt", "desc"), limit(cap));
      const snap = await getDocs(q);
      return snap.docs.map(toPost);
    }
    // Passing 0 is reserved for the admin's complete searchable Feed queue.
    // Iterate bounded pages so older content is not silently omitted after
    // the default 300 most recent posts.
    const all: CreatorPost[] = [];
    const pageSize = 250;
    let cursor: QueryDocumentSnapshot<DocumentData> | undefined;
    do {
      const constraints = [orderBy("createdAt", "desc"), ...(cursor ? [startAfter(cursor)] : []), limit(pageSize)];
      const snap = await getDocs(query(collection(db, FEED), ...constraints));
      all.push(...snap.docs.map(toPost));
      if (snap.size < pageSize) break;
      cursor = snap.docs[snap.docs.length - 1];
    } while (cursor);
    return all;
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getAllPostsForAdmin" });
    return [];
  }
}

/** Admin override to immediately end a post's boost (e.g. in response to a report), independent
 * of its expiry time (the ranker stops applying a boost once it expires). */
export async function adminClearBoost(postId: string): Promise<void> {
  try {
    await updateDoc(doc(db, FEED, postId), { boostLevel: 0, boostExpiresAt: null });
  } catch (error) {
    await logError(error, { operation: "creatorFeed.adminClearBoost", postId });
    throw error;
  }
}

/** Admin override for a post's For You eligibility — e.g. pulling a specific post out of the
 * algorithmic feed without banning its author outright. */
export async function adminSetForYouEligible(postId: string, eligible: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, FEED, postId), { forYouEligible: eligible });
  } catch (error) {
    await logError(error, { operation: "creatorFeed.adminSetForYouEligible", postId, eligible });
    throw error;
  }
}

/* ---------------------------- View / watch-time tracking ---------------------------- */

type EngagementKind = "view" | "watch" | "complete" | "replay" | "share" | "profileVisit";

/** Reports one engagement to the server, which counts each viewer once per action and caps watch time
 * (app/api/feed/engage). Signed-out viewers aren't counted. Never throws into the UI. */
async function sendEngagement(postId: string, kind: EngagementKind, seconds?: number): Promise<void> {
  try {
    const current = auth.currentUser;
    if (!current) return;
    const token = await current.getIdToken();
    await fetch("/api/feed/engage", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ postId, kind, ...(seconds ? { seconds } : {}) }),
      keepalive: true,
    });
  } catch {
    // Non-fatal — a missed signal isn't worth surfacing.
  }
}

/** A post came on screen: remember it on this device (so For You doesn't repeat it) and count the view. */
export async function incrementViewCount(postId: string, uid?: string): Promise<void> {
  markPostSeen(uid, postId);
  await sendEngagement(postId, "view");
}

/** Adds watched seconds to a video (FeedPostCard reports roughly every 5s of playback). */
export async function trackWatchTime(postId: string, seconds: number): Promise<void> {
  let remaining = Math.min(seconds, 600);
  while (remaining > 0) {
    const chunk = Math.min(60, remaining);
    await sendEngagement(postId, "watch", chunk);
    remaining -= chunk;
  }
}

/** The video crossed 80% played. */
export async function trackVideoCompleted(postId: string): Promise<void> {
  await sendEngagement(postId, "complete");
}

/** The video looped back to the start while still in view. */
export async function trackVideoReplay(postId: string): Promise<void> {
  await sendEngagement(postId, "replay");
}

/** The viewer tapped through to the author's profile from this post. */
export async function trackProfileVisit(postId: string): Promise<void> {
  await sendEngagement(postId, "profileVisit");
}

/** A share actually completed (not just the sheet opening). */
export async function trackShare(postId: string): Promise<void> {
  await sendEngagement(postId, "share");
}

/* ---------------------------- Boosting ---------------------------- */

export interface BoostResult {
  success: boolean;
  message?: string;
}

/** Spends coins to boost a post for a limited window — deducts the tier's cost from the author's
 * balance, logs a "boost" transaction, and stamps `boostLevel`/`boostExpiresAt`; the ranker applies the
 * tier's multiplier from the next request. Only the post's own author may boost it (mirrors the delete-post
 * ownership check, enforced again server-side by firestore.rules). */
export async function boostPost(uid: string, postId: string, level: 1 | 2 | 3): Promise<BoostResult> {
  try {
    const current = auth.currentUser;
    if (!current || current.uid !== uid) return { success: false, message: "Please sign in again." };
    const token = await current.getIdToken();
    const response = await fetch("/api/coins/boost", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ postId, level }),
    });
    const result = await response.json() as BoostResult;
    return response.ok ? result : { success: false, message: result.message ?? "Couldn't boost this post." };
  } catch (error) {
    await logError(error, { operation: "creatorFeed.boostPost", uid, postId, level });
    return { success: false, message: "Couldn't boost this post. Please try again." };
  }
}

/* ---------------------------- Drafts ---------------------------- */

function draftsCol(uid: string) {
  return collection(db, "users", uid, "drafts");
}

/** Saves (or overwrites, if `draftId` is given) a private draft under the author's own
 * `users/{uid}/drafts` subcollection — never the shared `creatorFeed` collection, so a draft is
 * never visible to anyone but its author even if the feed query logic has a bug. Returns the
 * draft's id. */
/** Recursively strips `undefined` values (top-level and nested one level, which is as deep as
 * any caller here actually nests — e.g. `badges`) from an object. Firestore's `addDoc`/
 * `updateDoc` reject any field whose value is `undefined` (as opposed to simply omitting the
 * key), and unlike createPost() — which builds its payload field-by-field with explicit `?? `
 * fallbacks — saveDraft() accepts a loose `Partial<CreatePostInput>` straight from the composer,
 * where e.g. `badges.isVerified` is `undefined` on any profile that hasn't set it. Stripping
 * here rather than in every caller keeps that guarantee in one place. */
function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;
    out[key] =
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? stripUndefined(value as Record<string, unknown>)
        : value;
  }
  return out as T;
}

export async function saveDraft(
  uid: string,
  draft: Partial<CreatePostInput> & { draftId?: string }
): Promise<string> {
  const { draftId, ...fields } = draft;
  try {
    const payload = stripUndefined({ ...fields, uid, isDraft: true, draftSavedAt: new Date().toISOString() });
    if (draftId) {
      await updateDoc(doc(draftsCol(uid), draftId), payload);
      return draftId;
    }
    const ref = await addDoc(draftsCol(uid), payload);
    return ref.id;
  } catch (error) {
    await logError(error, { operation: "creatorFeed.saveDraft", uid });
    throw error;
  }
}

/** All of one creator's saved drafts, most-recently-saved first. */
export async function getDrafts(uid: string): Promise<CreatorPost[]> {
  try {
    const q = query(draftsCol(uid), orderBy("draftSavedAt", "desc"));
    const snap = await getDocs(q);
    return snap.docs.map(toPost);
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getDrafts", uid });
    return [];
  }
}

export async function deleteDraft(uid: string, draftId: string): Promise<void> {
  try {
    await deleteDoc(doc(draftsCol(uid), draftId));
  } catch (error) {
    await logError(error, { operation: "creatorFeed.deleteDraft", uid, draftId });
    throw error;
  }
}

/** Publishes a saved draft to the live feed via the normal createPost() path, then deletes the
 * draft. Takes the same fields getForYouEligibility()'s caller would already have computed, plus
 * an explicit `forYouEligible` so this doesn't need its own role lookup. */
export async function publishDraft(uid: string, draftId: string, input: CreatePostInput): Promise<string> {
  const postId = await createPost(input);
  await deleteDraft(uid, draftId);
  return postId;
}

/* ---------------------------- Feed post comments (TikTok Feed Overhaul) ---------------------------- */

function feedCommentsCol(postId: string) {
  return collection(db, FEED, postId, "comments");
}

/** Real-time listener on a post's comments, newest first — powers the comment sheet. Unlike
 * series comments (paginated with a `take` + "Load more"), a feed post's comment sheet just
 * shows everything at once; TikTok-scale comment counts on a single post are rare enough here
 * that this doesn't need its own pagination yet. */
export function subscribeToFeedComments(
  postId: string,
  callback: (comments: FeedComment[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const q = query(feedCommentsCol(postId), orderBy("createdAt", "desc"));
  return onSnapshot(
    q,
    (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as FeedComment)),
    onError
  );
}

/** Posts a comment (or reply, via `parentId`) and bumps the post's `commentCount`. */
export async function addFeedComment(
  postId: string,
  comment: Omit<FeedComment, "id" | "createdAt" | "likes">
): Promise<void> {
  try {
    await addDoc(feedCommentsCol(postId), {
      ...comment,
      likes: [],
      createdAt: new Date().toISOString(),
    });
    await updateDoc(doc(db, FEED, postId), { commentCount: increment(1) });
    await updateLastActive(comment.uid);
  } catch (error) {
    await logError(error, { operation: "creatorFeed.addFeedComment", postId });
    throw error;
  }
}

export async function toggleFeedCommentLike(
  postId: string,
  commentId: string,
  uid: string,
  currentlyLiked: boolean
): Promise<void> {
  try {
    await updateDoc(doc(feedCommentsCol(postId), commentId), {
      likes: currentlyLiked ? arrayRemove(uid) : arrayUnion(uid),
    });
  } catch (error) {
    await logError(error, { operation: "creatorFeed.toggleFeedCommentLike", postId, commentId });
    throw error;
  }
}

/** Soft-deletes a comment (same pattern as series comments — the doc stays so any replies under
 * it keep a parent to render against) and decrements the post's commentCount. */
export async function deleteFeedComment(postId: string, commentId: string): Promise<void> {
  try {
    await updateDoc(doc(feedCommentsCol(postId), commentId), {
      isDeleted: true,
      deletedAt: new Date().toISOString(),
      text: "Comment deleted",
    });
    const ref = doc(db, FEED, postId);
    const snap = await getDoc(ref);
    if (snap.exists() && (snap.data().commentCount ?? 0) > 0) await updateDoc(ref, { commentCount: increment(-1) });
  } catch (error) {
    await logError(error, { operation: "creatorFeed.deleteFeedComment", postId, commentId });
    throw error;
  }
}

/* ---------------------------- Saved posts (bookmark) ---------------------------- */

function savedPostsCol(uid: string) {
  return collection(db, "users", uid, "savedPosts");
}

export async function savePost(uid: string, post: CreatorPost): Promise<void> {
  try {
    await setDoc(doc(savedPostsCol(uid), post.id), {
      postId: post.id,
      uid: post.uid,
      displayName: post.displayName,
      photoURL: post.photoURL ?? null,
      content: post.content,
      mediaType: post.mediaType ?? "none",
      attachments: post.attachments ?? [],
      videoUrl: post.videoUrl ?? null,
      videoPosterUrl: post.videoPosterUrl ?? null,
      videoCoverUrl: post.videoCoverUrl ?? null,
      savedAt: new Date().toISOString(),
    });
    await updateDoc(doc(db, FEED, post.id), { bookmarkCount: increment(1) }).catch(() => {});
  } catch (error) {
    await logError(error, { operation: "creatorFeed.savePost", uid, postId: post.id });
    throw error;
  }
}

export async function unsavePost(uid: string, postId: string): Promise<void> {
  try {
    await deleteDoc(doc(savedPostsCol(uid), postId));
    const snap = await getDoc(doc(db, FEED, postId)).catch(() => null);
    if (snap?.exists() && (snap.data().bookmarkCount ?? 0) > 0) await updateDoc(snap.ref, { bookmarkCount: increment(-1) }).catch(() => {});
  } catch (error) {
    await logError(error, { operation: "creatorFeed.unsavePost", uid, postId });
    throw error;
  }
}

export interface SavedPostEntry {
  postId: string;
  uid: string;
  displayName: string;
  photoURL?: string;
  content: string;
  mediaType: CreatorPost["mediaType"];
  attachments: string[];
  videoUrl?: string;
  videoPosterUrl?: string;
  videoCoverUrl?: string;
  savedAt: string;
}

/** Real-time set of postIds the signed-in viewer has saved — one listener per feed session
 * (mounted once, not per-card) so every TikTokFeedItem's bookmark button can just check
 * membership instead of each running its own Firestore read. */
export function subscribeToSavedPostIds(uid: string, callback: (ids: Set<string>) => void): Unsubscribe {
  return onSnapshot(
    savedPostsCol(uid),
    (snap) => callback(new Set(snap.docs.map((d) => d.id))),
    () => callback(new Set())
  );
}

/** Every post the profile's Library tab "Saved Posts" section shows, most-recently-saved first. */
export async function getSavedPosts(uid: string): Promise<SavedPostEntry[]> {
  try {
    const q = query(savedPostsCol(uid), orderBy("savedAt", "desc"));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as SavedPostEntry);
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getSavedPosts", uid });
    return [];
  }
}

/* ---------------------------- Reposts (TikTok-style) ---------------------------- */

/** Someone who reposted a post into their followers' Following feed. */
export interface RepostedBy {
  uid: string;
  displayName: string;
  handle?: string | null;
  createdAt: string;
}

/** Reposts (or un-reposts) a post through the server, which counts each person once. */
export async function setRepost(postId: string, repost: boolean): Promise<void> {
  const current = auth.currentUser;
  if (!current) throw new Error("Sign in to repost.");
  const token = await current.getIdToken();
  const response = await fetch("/api/feed/repost", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ postId, repost }),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(data.message ?? "Couldn't update your repost.");
  }
}

/** Ids of the posts `uid` has reposted, newest first (their profile's Reposts tab and share-sheet state). */
export async function getRepostedIds(uid: string, take = 300): Promise<string[]> {
  try {
    const snap = await getDocs(query(collection(db, "users", uid, "reposts"), orderBy("createdAt", "desc"), limit(take)));
    return snap.docs.map((d) => d.id);
  } catch {
    return [];
  }
}

/** The posts `uid` has reposted, newest repost first. Deleted or hidden posts drop out. */
export async function getRepostsByUser(uid: string, take = 60): Promise<CreatorPost[]> {
  const ids = await getRepostedIds(uid, take);
  const posts = await Promise.all(ids.map((id) => getPost(id).catch(() => null)));
  return posts.filter((p): p is CreatorPost => !!p && !p.isDraft);
}

/** Recent reposts by the people the viewer follows, as posts tagged with who reposted them, for the
 * Following feed. Reads a handful of recent reposts per followed account (most recently followed first). */
export async function getFollowingReposts(followingIds: string[], viewerUid?: string, before?: string): Promise<Array<CreatorPost & { repostedBy: RepostedBy }>> {
  const people = followingIds.slice(-25);
  try {
    // `before`: only reposts older than this (the next page down the Following feed).
    const lists = await Promise.all(people.map((uid) =>
      getDocs(before
        ? query(collection(db, "users", uid, "reposts"), where("createdAt", "<", before), orderBy("createdAt", "desc"), limit(5))
        : query(collection(db, "users", uid, "reposts"), orderBy("createdAt", "desc"), limit(5)))
        .then((snap) => snap.docs.map((d) => ({ postId: d.id, ...(d.data() as RepostedBy) })))
        .catch(() => [] as Array<RepostedBy & { postId: string }>),
    ));
    // Newest repost per post wins; never show the viewer's own posts back to them as reposts.
    const byPost = new Map<string, RepostedBy & { postId: string }>();
    for (const r of lists.flat().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))) {
      if (!byPost.has(r.postId)) byPost.set(r.postId, r);
    }
    const entries = [...byPost.values()].slice(0, 30);
    const posts = await Promise.all(entries.map((r) => getPost(r.postId).catch(() => null)));
    return posts.flatMap((p, i) => (p && !p.isDraft && p.uid !== viewerUid
      ? [{ ...p, repostedBy: { uid: entries[i].uid, displayName: entries[i].displayName, handle: entries[i].handle ?? null, createdAt: entries[i].createdAt } }]
      : []));
  } catch (error) {
    await logError(error, { operation: "creatorFeed.getFollowingReposts" });
    return [];
  }
}

/** Whether `uid` has reposted `postId`. */
export async function hasReposted(uid: string, postId: string): Promise<boolean> {
  try {
    return (await getDoc(doc(db, "users", uid, "reposts", postId))).exists();
  } catch {
    return false;
  }
}

/** The post's author pins one top-level comment to the top of the thread (or clears it with null). */
export async function setPinnedComment(postId: string, commentId: string | null): Promise<void> {
  await updateDoc(doc(db, FEED, postId), { pinnedCommentId: commentId });
}

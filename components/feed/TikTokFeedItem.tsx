"use client";

import { getPostVideoPoster } from "@/lib/feedMedia";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  Bookmark,
  Check,
  ChevronsDown,
  Gift,
  Download,
  EyeOff,
  Heart,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Music2,
  PictureInPicture2,
  Pin,
  PinOff,
  Play,
  Plus,
  Repeat2,
  Share2,
  BarChart3,
  Columns2,
  Scissors,
  Search,
  Sparkles,
  Sticker,
  Trash2,
} from "lucide-react";
import { gifStickerFromVideoUrl, stickerFromImageUrl, stillStickerFromVideoUrl } from "@/lib/postStickers";
import { saveSticker } from "@/lib/stickers";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import type { RemixMode } from "./RemixStudio";
import { formatCount } from "@/lib/formatCount";
import { followUser } from "@/lib/social";
import BoostModal from "./BoostModal";
const RemixStudio = dynamic(() => import("./RemixStudio"), { ssr: false });
const PostComposer = dynamic(() => import("./PostComposer"), { ssr: false });
const PostAnalyticsModal = dynamic(() => import("./PostAnalyticsModal"), { ssr: false });
import FeedCommentSheet from "./FeedCommentSheet";
import FeedShareSheet from "./FeedShareSheet";
import PollCard from "./PollCard";
import ReportButton from "@/components/social/ReportButton";
import GiftSheet from "@/components/gifts/GiftSheet";
import AiLabel from "./AiLabel";
import RatedPostCover, { usePostVisibility } from "./RatedPostCover";
import { SeriesPill } from "./SeriesSheet";
import { useLiveGifts } from "@/components/gifts/useLiveGifts";
import { Avatar } from "@/components/ui/Avatar";
import { PlatinumBadge } from "@/components/ui/Badges";
import { BirthdayBadge } from "@/components/ui/BirthdayBadge";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import MentionText from "@/components/ui/MentionText";
import AddToSpotifyButton from "@/components/feed/AddToSpotifyButton";
import { relatedSearches } from "@/lib/feedSearch";
import { useAuth } from "@/hooks/useAuth";
import { useFeedAudio } from "@/lib/audioContext";
import { tierImageUrl, tierVideoUrl } from "@/lib/mediaQuality";
import { audioUrlFromVideo } from "@/lib/sounds";
import {
  deletePost,
  incrementViewCount,
  likePost,
  pinPost,
  savePost,
  trackProfileVisit,
  trackVideoCompleted,
  trackVideoReplay,
  trackWatchTime,
  unpinPost,
  unsavePost,
} from "@/lib/creatorFeed";
import { getUserProfile } from "@/lib/firestore";
import { useCreatorCanEarn } from "@/hooks/useCreatorCanEarn";
import { usePostDownload } from "@/hooks/usePostDownload";
import { recordDwell, recordFeedSignal } from "@/lib/feedPreferences";
import { FlairName } from "@/components/oba/FlairName";
import { formatPostTimestamp, getUserProfileUrl, stringToColor } from "@/lib/utils";
import type { CreatorPost } from "@/types";
import { remixAllowed } from "@/lib/remixPolicy";
import { PaidPartCard } from "./PaidParts";

const BRAND_GRADIENTS = [
  "linear-gradient(135deg, #c4622d, #d4a843)",
  "linear-gradient(135deg, #3d6b4f, #9ecfef)",
  "linear-gradient(135deg, #7d6b9e, #d46a86)",
  "linear-gradient(135deg, #d4a843, #4e8a64)",
];

function brandGradientFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return BRAND_GRADIENTS[hash % BRAND_GRADIENTS.length];
}

/** "0:23" / "1:04" — the seek bar's drag label, deliberately not using formatPostTimestamp
 * (that's calendar time, this is playback position within the clip). */
function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export interface TikTokFeedItemProps {
  post: CreatorPost;
  isSaved: boolean;
  onDeleted: (postId: string) => void;
  feedActive?: boolean;
  onNotInterested?: () => void;
  /** Series player: called when the video reaches its end (instead of looping), to move on to the next part. */
  onPlaybackEnded?: () => void;
  /** Series player: the series' total, so the pill reads "Part 3 of 7". */
  seriesPartCount?: number;
}

/**
 * One full-viewport slide of the TikTok-style feed — the main /feed page renders a vertical
 * scroll-snap stack of these. Distinct from the older FeedPostCard (still used by the linear
 * Instagram-style lists on creator/profile pages), which stays muted-by-default and doesn't need
 * any of the double-tap/action-stack/comment-sheet chrome this needs.
 */
/**
 * What the viewer did to a post this session (like, save, tip), kept outside the component so a slide
 * that's unmounted while scrolled far away (see useActiveSlide) comes back as they left it, and so a saved
 * list that loads after the slide still shows correctly.
 */
const sessionState = new Map<string, { likes?: string[]; saved?: boolean; tipCount?: number }>();
/** Whether each author currently allows Duet/Stitch, looked up once per author per session. */
const remixPolicyCache = new Map<string, Promise<boolean>>();
function authorAllowsRemix(uid: string): Promise<boolean> {
  let p = remixPolicyCache.get(uid);
  if (!p) {
    p = getUserProfile(uid).then((a) => remixAllowed(a)).catch(() => false);
    remixPolicyCache.set(uid, p);
  }
  return p;
}

function remember(postId: string, patch: { likes?: string[]; saved?: boolean; tipCount?: number }) {
  sessionState.set(postId, { ...sessionState.get(postId), ...patch });
}

function TikTokFeedItem({ post, isSaved, onDeleted, feedActive = true, onNotInterested, onPlaybackEnded, seriesPartCount }: TikTokFeedItemProps) {
  const { user, profile } = useAuth();
  const { download: downloadPost, downloading: downloadingPost, canDownload } = usePostDownload(post);
  const { effectiveMuted, soundReady, volume, currentVideoId, playVideo, pauseVideo } = useFeedAudio();

  const [likes, setLikes] = useState(() => sessionState.get(post.id)?.likes ?? post.likes);
  const [liking, setLiking] = useState(false);
  // The saved list arrives asynchronously; follow it unless the viewer toggled save here this session.
  const [savedOverride, setSavedOverride] = useState<boolean | undefined>(() => sessionState.get(post.id)?.saved);
  const saved = savedOverride ?? isSaved;
  const setSaved = (value: boolean) => { setSavedOverride(value); remember(post.id, { saved: value }); };
  const [savingBookmark, setSavingBookmark] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [boostOpen, setBoostOpen] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [tipCount, setTipCount] = useState(() => sessionState.get(post.id)?.tipCount ?? post.giftCoins ?? 0);
  useEffect(() => { remember(post.id, { likes, tipCount }); }, [post.id, likes, tipCount]);
  const [likeBurst, setLikeBurst] = useState<{ x: number; y: number; key: number } | null>(null);
  const [inView, setInView] = useState(false);
  /** Within about one screen of the viewport: buffer the video so the next swipe starts instantly. */
  const [nearView, setNearView] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Beta feedback: TikTok-style video controls — tap anywhere to pause/play, a draggable seek
  // bar that appears on tap and fades after 2s idle.
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const [showPauseIcon, setShowPauseIcon] = useState(false);
  const [seekProgress, setSeekProgress] = useState(0);
  const [seekTimeLabel, setSeekTimeLabel] = useState("0:00 / 0:00");
  const [scrubbing, setScrubbing] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [videoTierFailed, setVideoTierFailed] = useState(false);
  const [imageTierFailed, setImageTierFailed] = useState(false);
  const [autoScroll, setAutoScroll] = useState(false);
  // TikTok gestures: press and hold opens the options sheet (or plays at 2× near the left/right
  // edge of a video), "Clear display" hides everything but the media, swipe left opens the profile.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [holdBoost, setHoldBoost] = useState(false);
  const [clearMode, setClearMode] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [followPending, setFollowPending] = useState(false);
  const router = useRouter();
  const pressRef = useRef<{ x: number; y: number; fired: boolean; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const suppressClickRef = useRef(false);
  const photoStripRef = useRef<HTMLDivElement>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const soundtrackRef = useRef<HTMLAudioElement>(null);
  const soundtrackStartsAt = Math.max(0, post.soundStartSec ?? 0);
  const soundtrackStopsAt = post.soundEndSec && post.soundEndSec > soundtrackStartsAt ? post.soundEndSec : null;
  const externalSound = !!post.soundUrl && (!post.videoUrl || post.soundSource !== "video_upload" || post.soundUrl !== audioUrlFromVideo(post.videoUrl));
  const lastTapRef = useRef(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewCountedRef = useRef(false);
  const completedRef = useRef(false);
  const watchTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const burstKeyRef = useRef(0);
  const lastVideoTimeRef = useRef(0);
  // For You interest model (lib/feedPreferences.ts): when this slide came on screen, how far the
  // video got, and whether a rewatch was already counted.
  const shownAtRef = useRef(0);
  const furthestRef = useRef(0);
  const replaySignalledRef = useRef(false);
  const soundErrorShownRef = useRef(false);

  const liked = !!user && likes.includes(user.uid);
  const isOwnPost = user?.uid === post.uid;
  const authorCanEarn = useCreatorCanEarn(post.uid);
  useLiveGifts(post.id, inView && feedActive, user?.uid);
  const isVideo = post.mediaType === "video" && !!post.videoUrl;
  const isImage = !isVideo && (post.attachments?.length ?? 0) > 0;
  const isPoll = post.type === "poll" && !!post.options;
  const [pollOptions, setPollOptions] = useState(post.options ?? []);
  const isPlayingVideo = isVideo && currentVideoId === post.id;
  const isFollowing = !!profile?.following?.includes(post.uid);

  // Claims/releases playback whenever this slide scrolls into/out of view, and runs the
  // 3-second-dwell view-count bump — same shape as FeedPostCard's own observer, threshold raised
  // to 0.75 since a full-viewport slide should be considered "current" only once it dominates
  // the screen.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setInView(entry.isIntersecting);
        if (entry.isIntersecting) {
          if (!shownAtRef.current) shownAtRef.current = Date.now();
          if (isVideo) playVideo(post.id);
          if (!isOwnPost && !viewCountedRef.current) {
            viewCountedRef.current = true;
            incrementViewCount(post.id, user?.uid);
          }
        } else {
          if (isVideo) pauseVideo(post.id);
          // How long they stayed, and how much they watched, is the strongest interest signal.
          if (shownAtRef.current && !isOwnPost) {
            recordDwell(user?.uid, post, Date.now() - shownAtRef.current, { video: isVideo, fraction: furthestRef.current });
          }
          shownAtRef.current = 0;
        }
      },
      { threshold: 0.75 }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (isVideo) pauseVideo(post.id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id, isVideo, isOwnPost]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !isVideo) return;
    const observer = new IntersectionObserver(([entry]) => setNearView(entry.isIntersecting), { rootMargin: "120% 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVideo]);

  // Drives the actual <video> element and its watch-time/completion/replay tracking.
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (isPlayingVideo && inView && feedActive && !manuallyPaused) {
      videoEl.play().catch(() => {});
      watchTimer.current = setInterval(() => { if (!videoEl.paused && !document.hidden) trackWatchTime(post.id, 5); }, 5000);
    } else {
      videoEl.pause();
      if (watchTimer.current) {
        clearInterval(watchTimer.current);
        watchTimer.current = null;
      }
    }
    return () => {
      if (watchTimer.current) {
        clearInterval(watchTimer.current);
        watchTimer.current = null;
      }
    };
  }, [isPlayingVideo, inView, feedActive, manuallyPaused, post.id]);

  // The selected music is a separate audio file, not the video track. Keep it in time
  // with video seeking/looping, and also play it on image/text/poll slides.
  useEffect(() => {
    const audio = soundtrackRef.current;
    if (!audio || !externalSound) return;
    const shouldPlay = inView && feedActive && !manuallyPaused && (!isVideo || isPlayingVideo);
    if (shouldPlay) {
      if (audio.paused) {
        // audio.duration is NaN until the file's metadata loads; setting a non-finite time throws.
        const length = (soundtrackStopsAt ?? (Number.isFinite(audio.duration) ? audio.duration : 60)) - soundtrackStartsAt;
        const offset = isVideo ? (videoRef.current?.currentTime ?? 0) % Math.max(0.1, length) : 0;
        const target = soundtrackStartsAt + offset;
        if (Number.isFinite(target)) {
          try { audio.currentTime = target; } catch { /* not seekable yet; starts from the top */ }
        }
        void audio.play().catch(() => {});
      }
    } else audio.pause();
    return () => { audio.pause(); };
  }, [externalSound, inView, feedActive, soundReady, manuallyPaused, isPlayingVideo, isVideo, soundtrackStartsAt, soundtrackStopsAt]);

  function syncSoundToVideo() {
    const video = videoRef.current;
    const audio = soundtrackRef.current;
    if (!video || !audio || !externalSound) return;
    const duration = (soundtrackStopsAt ?? (Number.isFinite(audio.duration) ? audio.duration : 0)) - soundtrackStartsAt;
    if (duration <= 0) return;
    const desired = soundtrackStartsAt + (video.currentTime % duration);
    if (Math.abs(audio.currentTime - desired) > 0.55) audio.currentTime = desired;
  }

  function loopSoundSegment() {
    const audio = soundtrackRef.current;
    if (!audio || !externalSound || !inView || !feedActive) return;
    if (soundtrackStopsAt && audio.currentTime >= soundtrackStopsAt - 0.04) audio.currentTime = soundtrackStartsAt;
  }

  // A manual pause only holds while this slide stays in view — scrolling away and back resets
  // it, matching TikTok/Instagram's own behavior, so a post doesn't stay silently paused forever
  // just because it was tapped once several scrolls ago.
  useEffect(() => {
    if (!inView) setManuallyPaused(false);
  }, [inView]);

  useEffect(() => {
    const videoEl = videoRef.current;
    const rate = holdBoost ? 2 : speed;
    if (videoEl) { videoEl.volume = volume; videoEl.playbackRate = rate; }
    if (soundtrackRef.current) { soundtrackRef.current.volume = volume; soundtrackRef.current.playbackRate = rate; }
  }, [volume, speed, holdBoost]);

  function handleTimeUpdate() {
    const v = videoRef.current;
    if (!v || !v.duration) return;
    if (lastVideoTimeRef.current > v.duration * 0.65 && v.currentTime < 0.25 && completedRef.current) { trackVideoReplay(post.id); signalReplay(); }
    lastVideoTimeRef.current = v.currentTime;
    furthestRef.current = Math.max(furthestRef.current, Math.min(1, v.currentTime / v.duration));
    if (!completedRef.current && v.currentTime / v.duration >= 0.8) {
      completedRef.current = true;
      trackVideoCompleted(post.id);
      recordFeedSignal(user?.uid, post, "completion");
    }
    syncSoundToVideo();
    // Keeps the seek bar's fill advancing during ordinary playback, not just while actively
    // dragging it — skipped while the viewer is mid-drag so their own finger position isn't
    // fought over by the video's own natural playback progress.
    if (!scrubbing) {
      setSeekProgress((v.currentTime / v.duration) * 100);
      setSeekTimeLabel(`${formatClock(v.currentTime)} / ${formatClock(v.duration)}`);
    }
  }

  function handleVideoLooped() {
    if (onPlaybackEnded) { onPlaybackEnded(); return; }
    if (autoScroll) {
      containerRef.current?.closest("[data-feed-scroll]")?.scrollBy({ top: containerRef.current.clientHeight, behavior: "smooth" });
    }
    // A loop is a "replay" once the viewer has already watched it through once this session.
    if (completedRef.current) { trackVideoReplay(post.id); signalReplay(); }
  }

  function signalReplay() {
    if (replaySignalledRef.current || isOwnPost) return;
    replaySignalledRef.current = true;
    recordFeedSignal(user?.uid, post, "replay");
  }

  async function handleLike() {
    if (!user || liking) return;
    setLiking(true);
    const wasLiked = liked;
    if (!wasLiked) recordFeedSignal(user.uid, post, "like");
    setLikes((prev) => (wasLiked ? prev.filter((id) => id !== user.uid) : [...prev, user.uid]));
    try {
      await likePost(user.uid, post.id, wasLiked);
    } catch {
      setLikes((prev) => (wasLiked ? [...prev, user.uid] : prev.filter((id) => id !== user.uid)));
    } finally {
      setLiking(false);
    }
  }

  /** Flashes the pause/play glyph for a moment, same "brief acknowledgement" pattern
   * StoryViewer's own pause indicator uses. */
  function flashPauseIcon() {
    setShowPauseIcon(true);
    setTimeout(() => setShowPauseIcon(false), 500);
  }

  /** The seek bar always stays visible; this refreshes its time after tap or drag. */
  function revealSeekBar() {
    updateSeekLabel();
  }

  function updateSeekLabel() {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    setSeekProgress(v.duration > 0 ? (v.currentTime / v.duration) * 100 : 0);
    setSeekTimeLabel(`${formatClock(v.currentTime)} / ${formatClock(v.duration)}`);
  }

  function handleTogglePlayPause() {
    if (!isVideo && !externalSound && (post.attachments?.length ?? 0) <= 1) return;
    setManuallyPaused((p) => !p);
    flashPauseIcon();
    if (isVideo) revealSeekBar();
  }

  function handleContainerClick(e: React.MouseEvent<HTMLDivElement>) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (clearMode) {
      setClearMode(false);
      return;
    }
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      lastTapRef.current = 0;
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      burstKeyRef.current += 1;
      setLikeBurst({ x: e.clientX - rect.left, y: e.clientY - rect.top, key: burstKeyRef.current });
      setTimeout(() => setLikeBurst(null), 700);
      if (!liked) handleLike();
    } else {
      lastTapRef.current = now;
      // Delayed just past the double-tap window, so a genuine double-tap (handled above, next
      // time this fires) can still cancel this single-tap action before it runs.
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = setTimeout(() => {
        handleTogglePlayPause();
        singleTapTimerRef.current = null;
      }, 300);
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const nearEdge = isVideo && (relX < 0.25 || relX > 0.75);
    const press = { x: e.clientX, y: e.clientY, fired: false, timer: null as ReturnType<typeof setTimeout> | null };
    press.timer = setTimeout(() => {
      press.fired = true;
      press.timer = null;
      if (nearEdge) setHoldBoost(true);
      else {
        setOptionsOpen(true);
        navigator.vibrate?.(12);
      }
    }, 450);
    pressRef.current = press;
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const press = pressRef.current;
    if (press?.timer && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) {
      clearTimeout(press.timer);
      press.timer = null;
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const press = pressRef.current;
    pressRef.current = null;
    if (!press) return;
    if (press.timer) clearTimeout(press.timer);
    setHoldBoost(false);
    if (press.fired) {
      suppressClickRef.current = true;
      return;
    }
    // Swipe left opens the creator's profile (photo carousels use horizontal swipes for photos).
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (dx < -70 && Math.abs(dy) < 45 && photoCount <= 1) {
      suppressClickRef.current = true;
      trackProfileVisit(post.id);
      recordFeedSignal(user?.uid, post, "profileVisit");
      router.push(profileHref);
    }
  }

  function handlePointerCancel() {
    if (pressRef.current?.timer) clearTimeout(pressRef.current.timer);
    pressRef.current = null;
    setHoldBoost(false);
  }

  async function handleFollowFromRail() {
    if (!user) {
      toast.error("Sign in to follow creators.");
      return;
    }
    setFollowPending(true);
    try {
      await followUser(user.uid, post.uid);
      recordFeedSignal(user.uid, post, "follow");
      const fresh = await getUserProfile(user.uid);
      useAuth.getState().setProfile(fresh);
    } catch {
      toast.error("Couldn't follow right now.");
    } finally {
      setFollowPending(false);
    }
  }

  const [makingSticker, setMakingSticker] = useState(false);
  // Duet / Stitch: record in the studio, then post the clip from the composer.
  const [remixMode, setRemixMode] = useState<RemixMode | null>(null);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [remixOk, setRemixOk] = useState<boolean | null>(null);
  useEffect(() => {
    if (!optionsOpen || !isVideo || isOwnPost || remixOk !== null) return;
    let active = true;
    void authorAllowsRemix(post.uid).then((ok) => active && setRemixOk(ok));
    return () => { active = false; };
  }, [optionsOpen, isVideo, isOwnPost, post.uid, remixOk]);
  const [remixClip, setRemixClip] = useState<{ mode: RemixMode; file: File; duration: number } | null>(null);

  /** TikTok's "Make a sticker": the photo on screen, or a 3-second GIF of the video moment on screen,
   * saved to the viewer's stickers for comments and messages. */
  async function handleMakeSticker(animated = false) {
    if (!user) { toast.error("Sign in to save stickers."); return; }
    const at = videoRef.current?.currentTime ?? 0;
    const url = isVideo
      ? animated
        ? gifStickerFromVideoUrl(post.videoUrl ?? "", at, videoRef.current?.duration || post.videoDuration)
        : stillStickerFromVideoUrl(post.videoUrl ?? "", at)
      : stickerFromImageUrl((post.attachments ?? [])[photoIndex] ?? (post.attachments ?? [])[0] ?? "");
    if (!url) { toast.error("Stickers can't be made from this post."); return; }
    setOptionsOpen(false);
    setMakingSticker(true);
    const toastId = `sticker-${post.id}`;
    toast.loading(animated ? "Making your GIF sticker…" : "Making your sticker…", { id: toastId });
    try {
      // Cloudinary renders the sticker on first request; make sure it really exists before saving it.
      const response = await fetch(url, { signal: AbortSignal.timeout(45000) });
      if (!response.ok || !(response.headers.get("content-type") ?? "").startsWith("image/")) throw new Error("render failed");
      await saveSticker(user.uid, url);
      toast.success("Saved to your stickers. Use it in comments and messages.", { id: toastId });
    } catch {
      toast.error("Couldn't make that sticker. Try another moment.", { id: toastId });
    } finally {
      setMakingSticker(false);
    }
  }

  async function handleToggleSave() {
    if (!user) {
      toast.error("Sign in to save posts.");
      return;
    }
    setSavingBookmark(true);
    const next = !saved;
    setSaved(next);
    try {
      if (next) { await savePost(user.uid, post); recordFeedSignal(user.uid, post, "save"); }
      else await unsavePost(user.uid, post.id);
    } catch {
      setSaved(!next);
      toast.error("Couldn't update your saved posts.");
    } finally {
      setSavingBookmark(false);
    }
  }

  async function handleVisitProfile() {
    trackProfileVisit(post.id);
  }

  async function handleDelete() {
    if (!user) return;
    setDeleting(true);
    try {
      await deletePost(user.uid, post.id);
      toast.success("Post deleted.");
      onDeleted(post.id);
    } catch {
      toast.error("Couldn't delete this post.");
      setDeleting(false);
    }
  }

  const isPinned = profile?.pinnedPosts?.includes(post.id) ?? false;

  async function handleTogglePin() {
    if (!user) return;
    setOptionsOpen(false);
    try {
      if (isPinned) {
        await unpinPost(user.uid, post.id);
        toast.success("Unpinned from profile.");
      } else {
        await pinPost(user.uid, post.id);
        toast.success("Pinned to profile.");
      }
      const fresh = await getUserProfile(user.uid);
      useAuth.getState().setProfile(fresh);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't update pinned posts.");
    }
  }

  const profileHref = getUserProfileUrl({ uid: post.uid, isCreator: true, handle: post.handle });
  const photos = isImage ? (post.attachments ?? []).slice(0, 35) : [];
  const photoCount = photos.length;
  // Following feed: shown when this slide is here because someone you follow reposted it.
  const repostedBy = (post as CreatorPost & { repostedBy?: { displayName: string; handle?: string | null } }).repostedBy;
  const soundHref = post.soundId ? `/sound/${encodeURIComponent(post.soundId)}` : null;
  const soundLabel = post.soundTitle
    ? post.soundArtist ? `${post.soundTitle} · ${post.soundArtist}` : post.soundTitle
    : isVideo ? `original sound - ${post.handle ? `@${post.handle}` : post.displayName}` : "";
  const gradient = brandGradientFor(post.uid + post.id);
  const related = useMemo(() => relatedSearches(post, 1), [post]);

  // Photo posts play as a slideshow, like TikTok's photo mode: advance every few seconds while on screen.
  useEffect(() => {
    if (photoCount <= 1 || !inView || !feedActive || manuallyPaused || optionsOpen) return;
    const timer = setInterval(() => {
      const strip = photoStripRef.current;
      if (!strip || strip.clientWidth === 0) return;
      const next = (Math.round(strip.scrollLeft / strip.clientWidth) + 1) % photoCount;
      strip.scrollTo({ left: next * strip.clientWidth, behavior: "smooth" });
    }, 3500);
    return () => clearInterval(timer);
  }, [photoCount, inView, feedActive, manuallyPaused, optionsOpen]);

  const playing = inView && feedActive && !manuallyPaused && (isVideo ? isPlayingVideo : true);
  const chrome = clearMode ? "pointer-events-none opacity-0" : "opacity-100";
  const railButton = "flex flex-col items-center gap-0.5 text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.6)]";
  const railCount = "font-noto text-[13px] font-bold tabular-nums text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]";
  const sheetRow = "flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-noto text-sm text-white hover:bg-white/10 disabled:opacity-50";

  return (
    <div
      ref={containerRef}
      data-feed-slide
      data-ileotaku-feed-video={isVideo ? "true" : undefined}
      className="relative isolate h-full min-h-0 w-full shrink-0 snap-start snap-always select-none overflow-hidden bg-[#060606] [-webkit-touch-callout:none] [touch-action:pan-y] md:rounded-[27px]"
      onClick={handleContainerClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={handlePointerCancel}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setOptionsOpen(true); }}
    >
      {/* ---------------------------- Media layer ---------------------------- */}
      {externalSound && <audio ref={soundtrackRef} src={post.soundUrl} preload="metadata" loop muted={effectiveMuted} onTimeUpdate={loopSoundSegment} onError={() => { if (!soundErrorShownRef.current && inView) { soundErrorShownRef.current = true; toast.error("This soundtrack is unavailable."); } }} aria-hidden="true" /> }
      {isVideo ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video
          ref={videoRef}
          src={videoTierFailed ? post.videoUrl : tierVideoUrl(post.videoUrl ?? "", post.videoResolution)}
          onError={() => setVideoTierFailed(true)}
          poster={getPostVideoPoster(post)}
          className="absolute inset-0 h-full w-full object-contain"
          muted={effectiveMuted || externalSound}
          loop={!autoScroll && !onPlaybackEnded}
          playsInline
          preload={nearView || inView ? "auto" : "metadata"}
          onTimeUpdate={handleTimeUpdate}
          onSeeked={syncSoundToVideo}
          onLoadedMetadata={updateSeekLabel}
          onEnded={handleVideoLooped}
        />
      ) : null}

      {isVideo && (
        <div
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center transition-opacity duration-200"
          style={{ opacity: showPauseIcon || (manuallyPaused && inView) ? 1 : 0 }}
        >
          <Play className="ml-1 h-20 w-20 fill-white/80 text-white/80 drop-shadow-2xl" />
        </div>
      )}

      {holdBoost && (
        <div className="pointer-events-none absolute left-1/2 top-16 z-50 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1.5 font-syne text-xs font-semibold text-white backdrop-blur">
          2× speed ▸▸
        </div>
      )}

      {isImage ? (
        photoCount > 1 ? (
          <>
            <div
              ref={photoStripRef}
              className="absolute inset-0 flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none] [touch-action:pan-x_pan-y] [&::-webkit-scrollbar]:hidden"
              onScroll={(e) => {
                const el = e.currentTarget;
                if (el.clientWidth > 0) setPhotoIndex(Math.round(el.scrollLeft / el.clientWidth));
              }}
            >
              {photos.map((src, i) => (
                <div key={`${src}-${i}`} className="relative h-full w-full shrink-0 snap-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={tierImageUrl(src, post.imageResolution)} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-2xl" />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={tierImageUrl(src, post.imageResolution)} alt={`Photo ${i + 1} of ${photoCount}`} loading={i < 2 ? "eager" : "lazy"} draggable={false} className="absolute inset-0 h-full w-full object-contain" />
                </div>
              ))}
            </div>
            <div className={`pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center gap-1.5 transition-opacity ${chrome}`}>
              {photos.map((_, i) => (
                <span key={i} className={`h-1.5 rounded-full transition-all ${i === photoIndex ? "w-4 bg-white" : "w-1.5 bg-white/50"}`} />
              ))}
            </div>
          </>
        ) : (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageTierFailed ? photos[0] : tierImageUrl(photos[0], post.imageResolution)} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-2xl" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageTierFailed ? photos[0] : tierImageUrl(photos[0], post.imageResolution)}
              onError={() => setImageTierFailed(true)}
              alt=""
              draggable={false}
              className="absolute inset-0 h-full w-full object-contain"
            />
          </>
        )
      ) : !isVideo && isPoll ? (
        <div className="absolute inset-0 flex items-center justify-center p-6" style={{ background: `linear-gradient(160deg, ${stringToColor(post.uid)}, #0c0a08)` }}>
          <div className="w-full max-w-sm" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
            <PollCard post={{ ...post, options: pollOptions }} onVoted={setPollOptions} />
          </div>
        </div>
      ) : !isVideo ? (
        <div
          className="absolute inset-0 flex items-center justify-center p-10"
          style={{ background: post.type === "milestone" ? gradient : `linear-gradient(160deg, ${stringToColor(post.uid)}, #0c0a08)` }}
        >
          <p className="text-center font-cinzel text-2xl leading-relaxed text-ivory drop-shadow-lg">
            {post.content}
          </p>
        </div>
      ) : null}

      <div className={`pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/75 via-black/25 to-transparent transition-opacity ${chrome}`} />

      {/* ---------------------------- Double-tap heart burst ---------------------------- */}
      {likeBurst && (
        <Heart
          key={likeBurst.key}
          className="like-burst pointer-events-none absolute z-40 h-24 w-24 fill-clay text-clay drop-shadow-2xl"
          style={{ left: likeBurst.x - 48, top: likeBurst.y - 48 }}
        />
      )}

      {/* ---------------------------- Progress bar (thin; thickens while you drag) ---------------------------- */}
      {isVideo && (
        <div
          className="group absolute inset-x-0 bottom-0 z-40 h-5"
          data-testid="feed-video-controls"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {scrubbing && (
            <div className="pointer-events-none absolute bottom-8 left-1/2 -translate-x-1/2 font-mono text-2xl font-semibold tabular-nums text-white drop-shadow-lg">
              {seekTimeLabel.replace(" / ", " / ")}
            </div>
          )}
          <div className={`pointer-events-none absolute inset-x-0 bottom-0 bg-white/25 transition-all ${scrubbing ? "h-1.5" : "h-[3px] group-hover:h-1.5"}`} />
          <div
            className={`pointer-events-none absolute bottom-0 left-0 bg-white transition-[height] ${scrubbing ? "h-1.5" : "h-[3px] group-hover:h-1.5"}`}
            style={{ width: `${seekProgress}%` }}
          />
          <input
            type="range"
            aria-label="Seek feed video"
            aria-valuetext={seekTimeLabel}
            data-testid="feed-video-seek"
            className="absolute inset-0 h-5 w-full cursor-pointer touch-pan-x opacity-0"
            min={0} max={100} step={0.1}
            value={Math.max(0, Math.min(100, seekProgress))}
            onPointerDown={(e) => { e.stopPropagation(); setScrubbing(true); }}
            onPointerUp={(e) => { e.stopPropagation(); setScrubbing(false); }}
            onPointerCancel={() => setScrubbing(false)}
            onBlur={() => setScrubbing(false)}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const video = videoRef.current;
              if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
              const progress = Number(e.target.value);
              video.currentTime = video.duration * progress / 100;
              setSeekProgress(progress);
              setSeekTimeLabel(`${formatClock(video.currentTime)} / ${formatClock(video.duration)}`);
              syncSoundToVideo();
            }}
          />
        </div>
      )}

      {/* ---------------------------- Bottom-left: creator, caption, sound ---------------------------- */}
      <div
        className={`absolute bottom-0 left-0 z-20 max-w-[calc(100%-5rem)] px-4 transition-opacity ${isVideo ? "pb-6" : photoCount > 1 ? "pb-9" : "pb-5"} ${chrome}`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <AiLabel aiGenerated={post.aiGenerated} className="mb-1.5 mr-1.5" />
        {post.seriesId && (
          <SeriesPill seriesId={post.seriesId} seriesTitle={post.seriesTitle}
            part={post.seriesPart} partCount={seriesPartCount} className="mb-1.5 mr-1.5" />
        )}
        {post.remixOf && (
          <Link href={`/feed/${post.remixOf.postId}`} className="mb-1.5 mr-1.5 inline-flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 font-noto text-[11px] font-semibold text-white backdrop-blur">
            {post.remixOf.type === "duet" ? <Columns2 className="h-3 w-3" /> : <Scissors className="h-3 w-3" />}
            {post.remixOf.type === "duet" ? "Duet" : "Stitch"} with {post.remixOf.handle ? `@${post.remixOf.handle}` : "the original"}
          </Link>
        )}
        {repostedBy && (
          <p className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 font-noto text-[11px] font-semibold text-white backdrop-blur">
            <Repeat2 className="h-3 w-3" /> {repostedBy.displayName} reposted
          </p>
        )}
        <Link href={profileHref} onClick={handleVisitProfile} className="flex min-w-0 items-center gap-1 font-syne text-[15px] font-bold text-white drop-shadow">
          <FlairName uid={post.uid} className="truncate">{post.handle ? `@${post.handle}` : post.displayName}</FlairName>
          <VerificationBadge user={post} size={14} />
          <PlatinumBadge isPlatinum={post.isPlatinum} className="h-3.5 w-3.5" />
          <BirthdayBadge birthday={post.authorBirthday} size={14} />
          <span className="ml-1 shrink-0 font-noto text-xs font-normal text-white/70">· {formatPostTimestamp(post.createdAt)}</span>
        </Link>

        {!isPoll && post.content && (isVideo || isImage) && (
          <div className="mt-1.5 font-noto text-sm leading-snug text-white/95 drop-shadow">
            <span className={captionExpanded ? "" : "line-clamp-2"}><MentionText text={post.content} /></span>
            {post.content.length > 90 && (
              <button type="button" onClick={() => setCaptionExpanded((v) => !v)} className="font-semibold text-white">
                {captionExpanded ? "less" : "more"}
              </button>
            )}
          </div>
        )}

        {soundLabel && (
          soundHref ? (
            <Link href={soundHref} className="mt-2 flex max-w-[16rem] items-center gap-1.5 overflow-hidden font-noto text-[13px] text-white">
              <Music2 className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 overflow-hidden"><span className="feed-marquee whitespace-nowrap">{soundLabel}</span></span>
            </Link>
          ) : (
            <p className="mt-2 flex max-w-[16rem] items-center gap-1.5 overflow-hidden font-noto text-[13px] text-white">
              <Music2 className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 overflow-hidden"><span className="feed-marquee whitespace-nowrap">{soundLabel}</span></span>
            </p>
          )
        )}
        {post.soundSpotifyId && <AddToSpotifyButton trackId={post.soundSpotifyId} variant="overlay" className="mt-2" />}
        {related.length > 0 && (
          <div className="mt-2 flex max-w-[18rem] items-center gap-1.5 overflow-hidden font-noto text-[12px] text-white/90">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="shrink-0 text-white/70">{related[0].searched ? "Others searched for" : "Search"}</span>
            <Link href={`/feed/search?q=${encodeURIComponent(related[0].query)}`} className="min-w-0 truncate font-semibold text-white hover:underline">{related[0].query}</Link>
          </div>
        )}
      </div>

      {/* ---------------------------- Right rail ---------------------------- */}
      <div
        className={`absolute bottom-0 right-0 z-20 flex flex-col items-center gap-4 px-2.5 transition-opacity ${isVideo ? "pb-7" : photoCount > 1 ? "pb-10" : "pb-6"} ${chrome}`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="relative mb-1">
          <Link href={profileHref} onClick={handleVisitProfile} aria-label={`${post.displayName}'s profile`}>
            <Avatar uid={post.uid} photoURL={post.photoURL} displayName={post.displayName} size={46} className="border-2 border-white" />
          </Link>
          {!isOwnPost && (
            isFollowing ? (
              <span className="absolute -bottom-2 left-1/2 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-white text-clay" aria-label="Following">
                <Check className="h-3 w-3" strokeWidth={3} />
              </span>
            ) : (
              <button
                type="button"
                onClick={handleFollowFromRail}
                disabled={followPending}
                aria-label={`Follow ${post.displayName}`}
                className="absolute -bottom-2 left-1/2 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-clay text-white shadow"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={3} />
              </button>
            )
          )}
        </div>

        <button type="button" onClick={handleLike} disabled={!user} aria-label={liked ? "Unlike" : "Like"} aria-pressed={liked} className={railButton}>
          <Heart className={`h-8 w-8 transition-transform active:scale-125 ${liked ? "fill-clay text-clay" : "fill-white/10"}`} />
          <span className={railCount}>{formatCount(likes.length)}</span>
        </button>

        <button type="button" onClick={() => setCommentsOpen(true)} aria-label="Comments" className={railButton}>
          <MessageCircle className="h-8 w-8 fill-white/10" />
          <span className={railCount}>{formatCount(post.commentCount)}</span>
        </button>

        <button type="button" onClick={handleToggleSave} disabled={savingBookmark} aria-label={saved ? "Remove from saved" : "Save"} className={railButton}>
          <Bookmark className={`h-8 w-8 ${saved ? "fill-gold text-gold" : "fill-white/10"}`} />
          <span className={railCount}>{formatCount((post.bookmarkCount ?? 0) + (saved && !isSaved ? 1 : 0) - (!saved && isSaved ? 1 : 0))}</span>
        </button>

        <button type="button" onClick={() => setShareOpen(true)} aria-label="Share" className={railButton}>
          <Share2 className="h-8 w-8" />
          <span className={railCount}>{formatCount(post.shareCount)}</span>
        </button>

        {!isOwnPost && authorCanEarn && (
          <button type="button" onClick={() => setGiftOpen(true)} disabled={!user} aria-label="Send a gift" className={railButton}>
            <Gift className="h-7 w-7 text-gold drop-shadow" />
            {tipCount > 0 && <span className={railCount}>{formatCount(tipCount)}</span>}
          </button>
        )}

        <button type="button" onClick={() => setOptionsOpen(true)} aria-label="More options" className={railButton}>
          <MoreHorizontal className="h-7 w-7" />
        </button>

        {soundLabel && (
          <Link
            href={soundHref ?? profileHref}
            aria-label={`Sound: ${soundLabel}`}
            className="mt-1 flex h-11 w-11 items-center justify-center rounded-full bg-[conic-gradient(from_0deg,#1a1a1a,#3a3a3a,#1a1a1a,#3a3a3a,#1a1a1a)] p-2.5 shadow-lg animate-[spin_5s_linear_infinite]"
            style={{ animationPlayState: playing ? "running" : "paused" }}
          >
            {post.soundArt
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={post.soundArt} alt="" className="h-6 w-6 rounded-full object-cover" />
              : <Avatar uid={post.uid} photoURL={post.photoURL} displayName={post.displayName} size={24} />}
          </Link>
        )}
      </div>

      {/* ---------------------------- Options sheet (press and hold, right-click or "…") ---------------------------- */}
      {optionsOpen && (
        <>
          <button aria-label="Close options" type="button" className="absolute inset-0 z-[55] cursor-default bg-black/40" onClick={(e) => { e.stopPropagation(); setOptionsOpen(false); }} />
          <div
            role="dialog"
            aria-label="Post options"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 z-[56] max-h-[80%] overflow-y-auto rounded-t-3xl bg-[#1c1b1b]/97 p-3 pb-6 text-white shadow-2xl backdrop-blur-xl"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25" />
            {isVideo && (
              <div className="mb-2 px-3">
                <p className="mb-2 font-syne text-xs text-white/60">Playback speed</p>
                <div className="flex gap-1.5">
                  {[0.5, 1, 1.5, 2].map((rate) => (
                    <button type="button" key={rate} onClick={() => setSpeed(rate)} aria-pressed={speed === rate}
                      className={`flex-1 rounded-full py-2 font-mono text-xs ${speed === rate ? "bg-white text-black" : "bg-white/10 text-white"}`}>{rate}×</button>
                  ))}
                </div>
              </div>
            )}
            <button type="button" className={sheetRow} onClick={() => { setClearMode(true); setOptionsOpen(false); }}>
              <EyeOff className="h-5 w-5" /> Clear display
            </button>
            {isVideo && (
              <label className={`${sheetRow} cursor-pointer justify-between`}>
                <span className="flex items-center gap-3"><ChevronsDown className="h-5 w-5" /> Auto scroll</span>
                <input type="checkbox" className="h-4 w-4 accent-clay" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
              </label>
            )}
            {canDownload && (
              <button type="button" className={sheetRow} disabled={downloadingPost} onClick={() => { void downloadPost(); setOptionsOpen(false); }}>
                <Download className="h-5 w-5" /> {isVideo ? "Save video" : "Save photo"}
              </button>
            )}
            {isVideo && (isOwnPost || remixOk) && post.paidMedia !== true && (
              <>
                <button type="button" className={sheetRow} onClick={() => { if (!user) { toast.error("Sign in to duet."); return; } setOptionsOpen(false); setRemixMode("duet"); }}>
                  <Columns2 className="h-5 w-5" /> Duet
                </button>
                <button type="button" className={sheetRow} onClick={() => { if (!user) { toast.error("Sign in to stitch."); return; } setOptionsOpen(false); setRemixMode("stitch"); }}>
                  <Scissors className="h-5 w-5" /> Stitch
                </button>
              </>
            )}
            {canDownload && (isVideo || isImage) && (
              <>
                <button type="button" className={sheetRow} disabled={makingSticker} onClick={() => void handleMakeSticker(false)}>
                  <Sticker className="h-5 w-5" /> Make a sticker
                </button>
                {isVideo && (
                  <button type="button" className={sheetRow} disabled={makingSticker} onClick={() => void handleMakeSticker(true)}>
                    <Sticker className="h-5 w-5" /> Make a GIF sticker
                  </button>
                )}
              </>
            )}
            <button type="button" className={sheetRow} onClick={() => { void handleToggleSave(); setOptionsOpen(false); }}>
              <Bookmark className="h-5 w-5" /> {saved ? "Remove from favourites" : "Add to favourites"}
            </button>
            <button type="button" className={sheetRow} onClick={() => { void navigator.clipboard.writeText(`${window.location.origin}/feed/${post.id}`).then(() => toast.success("Link copied")).catch(() => toast.error("Couldn't copy link.")); setOptionsOpen(false); }}>
              <Link2 className="h-5 w-5" /> Copy link
            </button>
            {isVideo && (
              <button type="button" className={sheetRow} onClick={() => {
                const v = videoRef.current;
                if (v && "requestPictureInPicture" in v) void v.requestPictureInPicture().catch(() => toast.error("Floating player unavailable."));
                else toast.error("Your browser does not support floating video.");
                setOptionsOpen(false);
              }}>
                <PictureInPicture2 className="h-5 w-5" /> Floating player
              </button>
            )}
            {isOwnPost ? (
              <>
                <button type="button" className={sheetRow} onClick={() => { setOptionsOpen(false); setAnalyticsOpen(true); }}>
                  <BarChart3 className="h-5 w-5" /> Post analytics
                </button>
                <button type="button" className={`${sheetRow} text-clay2`} onClick={() => { setOptionsOpen(false); setBoostOpen(true); }}>
                  <Sparkles className="h-5 w-5" /> Boost this post
                </button>
                <button type="button" className={sheetRow} onClick={handleTogglePin}>
                  {isPinned ? <PinOff className="h-5 w-5" /> : <Pin className="h-5 w-5" />} {isPinned ? "Unpin from profile" : "Pin to profile"}
                </button>
                <button type="button" className={`${sheetRow} text-clay2`} onClick={handleDelete} disabled={deleting}>
                  <Trash2 className="h-5 w-5" /> Delete post
                </button>
              </>
            ) : (
              <>
                <button type="button" className={sheetRow} onClick={() => { onNotInterested?.(); setOptionsOpen(false); }}>
                  <EyeOff className="h-5 w-5" /> Not interested
                </button>
                <div className="px-3 py-2">
                  <ReportButton targetType="post" targetId={post.id} targetUserId={post.uid} label="Report post" />
                </div>
              </>
            )}
          </div>
        </>
      )}
      {/* Presses inside these sheets must not reach the slide (pause, press-and-hold, swipe). */}
      <div className="contents" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
      <FeedCommentSheet postId={post.id} postAuthorUid={post.uid} postAuthorName={post.displayName} postAuthorPhotoURL={post.photoURL} open={commentsOpen} onClose={() => setCommentsOpen(false)} onCommented={() => recordFeedSignal(user?.uid, post, "comment")} />
      <FeedShareSheet post={post} open={shareOpen} onClose={() => setShareOpen(false)} />
      <GiftSheet
        open={giftOpen}
        onClose={() => setGiftOpen(false)}
        recipient={{ uid: post.uid, name: post.displayName, photoURL: post.photoURL }}
        context={{ type: "post", postId: post.id }}
        onSent={(g) => setTipCount((c) => c + g.coins * g.quantity)}
      />
      <BoostModal open={boostOpen} onClose={() => setBoostOpen(false)} postId={post.id} onBoosted={() => {}} />
      </div>
      {analyticsOpen && createPortal(
        <div onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <PostAnalyticsModal post={post} open onClose={() => setAnalyticsOpen(false)} zIndex={240} />
        </div>,
        document.body,
      )}
      {remixMode && createPortal(
        <RemixStudio
          post={post}
          mode={remixMode}
          onClose={() => setRemixMode(null)}
          onDone={(file, duration) => { setRemixClip({ mode: remixMode, file, duration }); setRemixMode(null); }}
        />,
        document.body,
      )}
      {remixClip && createPortal(
        <PostComposer
          open
          onOpenChange={(o) => { if (!o) setRemixClip(null); }}
          onPosted={() => { setRemixClip(null); toast.success(remixClip.mode === "duet" ? "Duet posted" : "Stitch posted"); }}
          initialVideoFile={{ file: remixClip.file, duration: remixClip.duration }}
          initialRemix={{ type: remixClip.mode, postId: post.id, uid: post.uid, handle: post.handle ?? null }}
          initialContent={`${remixClip.mode === "duet" ? "Duet" : "Stitch"} with @${post.handle ?? post.displayName} `}
        />,
        document.body,
      )}
    </div>
  );
}

/** Content ratings: viewers who may not see this post get a cover, and its media never loads. */
function RatedTikTokFeedItem(props: TikTokFeedItemProps) {
  const visibility = usePostVisibility(props.post);
  if (visibility !== "visible") return <RatedPostCover post={props.post} visibility={visibility} variant="full" />;
  // A paid series part has no public video; outside its series it's a locked cover.
  if (props.post.paidMedia === true && !props.post.videoUrl) return <PaidPartCard post={props.post} variant="full" />;
  return <TikTokFeedItem {...props} />;
}

export default memo(RatedTikTokFeedItem);

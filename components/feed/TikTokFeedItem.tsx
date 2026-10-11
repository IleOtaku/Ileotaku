"use client";

import { memo, useEffect, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import {
  Bookmark,
  Coins,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Pin,
  PinOff,
  Play,
  Share2,
  Sparkles,
  Trash2,
} from "lucide-react";
import BoostModal from "./BoostModal";
import FeedCommentSheet from "./FeedCommentSheet";
import FeedShareSheet from "./FeedShareSheet";
import PollCard from "./PollCard";
import FollowButton from "@/components/social/FollowButton";
import ReportButton from "@/components/social/ReportButton";
import TipModal from "@/components/monetisation/TipModal";
import { Avatar } from "@/components/ui/Avatar";
import { PlatinumBadge } from "@/components/ui/Badges";
import { BirthdayBadge } from "@/components/ui/BirthdayBadge";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import MentionText from "@/components/ui/MentionText";
import { useAuth } from "@/hooks/useAuth";
import { useFeedAudio } from "@/lib/audioContext";
import { getVideoThumbnail } from "@/lib/cloudinary";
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
import { downloadMediaDirect } from "@/lib/videoDownload";
import { recordFeedSignal } from "@/lib/feedPreferences";
import { formatPostTimestamp, getUserProfileUrl, stringToColor } from "@/lib/utils";
import type { CreatorPost } from "@/types";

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
}

/**
 * One full-viewport slide of the TikTok-style feed — the main /feed page renders a vertical
 * scroll-snap stack of these. Distinct from the older FeedPostCard (still used by the linear
 * Instagram-style lists on creator/profile pages), which stays muted-by-default and doesn't need
 * any of the double-tap/action-stack/comment-sheet chrome this needs.
 */
function TikTokFeedItem({ post, isSaved, onDeleted, feedActive = true, onNotInterested }: TikTokFeedItemProps) {
  const { user, profile } = useAuth();
  const { effectiveMuted, soundReady, volume, currentVideoId, playVideo, pauseVideo } = useFeedAudio();

  const [likes, setLikes] = useState(post.likes);
  const [liking, setLiking] = useState(false);
  const [saved, setSaved] = useState(isSaved);
  const [savingBookmark, setSavingBookmark] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [boostOpen, setBoostOpen] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);
  const [tipCount, setTipCount] = useState(post.tipCount ?? 0);
  const [likeBurst, setLikeBurst] = useState<{ x: number; y: number; key: number } | null>(null);
  const [inView, setInView] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Beta feedback: TikTok-style video controls — tap anywhere to pause/play, a draggable seek
  // bar that appears on tap and fades after 2s idle.
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const [showPauseIcon, setShowPauseIcon] = useState(false);
  const [, setSeekBarVisible] = useState(false);
  const [seekProgress, setSeekProgress] = useState(0);
  const [seekTimeLabel, setSeekTimeLabel] = useState("0:00 / 0:00");
  const [scrubbing, setScrubbing] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [videoTierFailed, setVideoTierFailed] = useState(false);
  const [imageTierFailed, setImageTierFailed] = useState(false);
  const [autoScroll, setAutoScroll] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const soundtrackRef = useRef<HTMLAudioElement>(null);
  const soundtrackStartsAt = Math.max(0, post.soundStartSec ?? 0);
  const soundtrackStopsAt = post.soundEndSec && post.soundEndSec > soundtrackStartsAt ? post.soundEndSec : null;
  const externalSound = !!post.soundUrl && (!post.videoUrl || post.soundSource !== "video_upload" || post.soundUrl !== audioUrlFromVideo(post.videoUrl));
  const seekBarRef = useRef<HTMLDivElement>(null);
  const lastTapRef = useRef(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekBarHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewCountedRef = useRef(false);
  const completedRef = useRef(false);
  const watchTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const burstKeyRef = useRef(0);
  const lastVideoTimeRef = useRef(0);
  const soundErrorShownRef = useRef(false);

  const liked = !!user && likes.includes(user.uid);
  const isOwnPost = user?.uid === post.uid;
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
          if (isVideo) playVideo(post.id);
          if (!isOwnPost && !viewCountedRef.current) {
            viewCountedRef.current = true;
            incrementViewCount(post.id, user?.uid);
          }
        } else if (isVideo) {
          pauseVideo(post.id);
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
        audio.currentTime = soundtrackStartsAt + (isVideo ? (videoRef.current?.currentTime ?? 0) % Math.max(0.1, (soundtrackStopsAt ?? audio.duration ?? 60) - soundtrackStartsAt) : 0);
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
    if (videoEl) { videoEl.volume = volume; videoEl.playbackRate = speed; }
    if (soundtrackRef.current) { soundtrackRef.current.volume = volume; soundtrackRef.current.playbackRate = speed; }
  }, [volume, speed]);

  function handleTimeUpdate() {
    const v = videoRef.current;
    if (!v || !v.duration) return;
    if (lastVideoTimeRef.current > v.duration * 0.65 && v.currentTime < 0.25 && completedRef.current) trackVideoReplay(post.id);
    lastVideoTimeRef.current = v.currentTime;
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
    if (autoScroll) {
      containerRef.current?.closest("[data-feed-scroll]")?.scrollBy({ top: containerRef.current.clientHeight, behavior: "smooth" });
    }
    // A loop is a "replay" once the viewer has already watched it through once this session.
    if (completedRef.current) trackVideoReplay(post.id);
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

  /** Shows the seek bar (with the current position/duration label) and restarts its 2-second
   * auto-hide countdown — called on every tap and on every drag movement, so it never disappears
   * mid-interaction. */
  function revealSeekBar() {
    setSeekBarVisible(true);
    updateSeekLabel();
    if (seekBarHideTimer.current) clearTimeout(seekBarHideTimer.current);
    seekBarHideTimer.current = setTimeout(() => setSeekBarVisible(false), 2000);
  }

  function updateSeekLabel() {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    setSeekProgress(v.duration > 0 ? (v.currentTime / v.duration) * 100 : 0);
    setSeekTimeLabel(`${formatClock(v.currentTime)} / ${formatClock(v.duration)}`);
  }

  function handleTogglePlayPause() {
    if (!isVideo && !externalSound) return;
    setManuallyPaused((p) => !p);
    flashPauseIcon();
    if (isVideo) revealSeekBar();
  }

  function handleContainerClick(e: React.MouseEvent<HTMLDivElement>) {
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

  function handleSeek(e: React.MouseEvent | React.TouchEvent) {
    const bar = seekBarRef.current;
    const v = videoRef.current;
    if (!bar || !v || !Number.isFinite(v.duration)) return;
    const rect = bar.getBoundingClientRect();
    const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
    const position = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    v.currentTime = position * v.duration;
    syncSoundToVideo();
    setSeekProgress(position * 100);
    setSeekTimeLabel(`${formatClock(v.currentTime)} / ${formatClock(v.duration)}`);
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
    setMenuOpen(false);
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
  const gradient = brandGradientFor(post.uid + post.id);

  return (
    <div
      ref={containerRef}
      data-feed-slide
      className="relative h-[100dvh] w-full shrink-0 snap-start overflow-hidden bg-black md:h-full md:rounded-2xl"
      onClick={handleContainerClick}
      onContextMenu={e => { if (!isVideo) return; e.preventDefault(); const rect = e.currentTarget.getBoundingClientRect(); setContextMenu({ x: Math.max(8, Math.min(e.clientX - rect.left, rect.width - 238)), y: Math.max(8, Math.min(e.clientY - rect.top, rect.height - 310)) }); }}
    >
      {/* ---------------------------- Media layer ---------------------------- */}
      {externalSound && <audio ref={soundtrackRef} src={post.soundUrl} preload="metadata" loop muted={effectiveMuted} onTimeUpdate={loopSoundSegment} onError={() => { if (!soundErrorShownRef.current && inView) { soundErrorShownRef.current = true; toast.error("This soundtrack is unavailable."); } }} aria-hidden="true" /> }
      {isVideo ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video
          ref={videoRef}
          src={videoTierFailed ? post.videoUrl : tierVideoUrl(post.videoUrl ?? "", post.videoResolution)}
          onError={() => setVideoTierFailed(true)}
          poster={post.videoUrl ? getVideoThumbnail(post.videoUrl) : post.videoPosterUrl}
          className="absolute inset-0 h-full w-full object-contain"
          muted={effectiveMuted || externalSound}
          loop={!autoScroll}
          playsInline
          onTimeUpdate={handleTimeUpdate}
          onSeeked={syncSoundToVideo}
          onLoadedMetadata={updateSeekLabel}
          onEnded={handleVideoLooped}
        />
      ) : null}

      {isVideo && (
        <>
          {/* Tap-to-pause/play glyph — flashes briefly, same pattern as StoryViewer's own pause
              indicator, rather than staying on screen for the whole paused duration. */}
          <div
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center transition-opacity duration-200"
            style={{ opacity: showPauseIcon ? 1 : 0 }}
          >
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm">
              {manuallyPaused ? <Play className="ml-1 h-7 w-7 fill-white" /> : <Pause className="h-7 w-7 fill-white" />}
            </span>
          </div>

          {/* Persistent accessible seek control with a larger touch target and live progress. */}
          <div
            className="absolute inset-x-0 bottom-0 z-20 px-3 pb-1 transition-opacity duration-300"
            style={{ opacity: 1, pointerEvents: "auto" }}
            onClick={(e) => e.stopPropagation()}
          >
            {scrubbing && (
              <p className="mb-1 text-center font-noto text-[11px] text-white">{seekTimeLabel}</p>
            )}
            <div
              ref={seekBarRef}
              className="relative h-5 w-full cursor-pointer touch-none"
              onMouseDown={(e) => {
                setScrubbing(true);
                handleSeek(e);
              }}
              onMouseMove={(e) => {
                if (e.buttons === 1) {
                  handleSeek(e);
                  revealSeekBar();
                }
              }}
              onMouseUp={() => setScrubbing(false)}
              onMouseLeave={() => setScrubbing(false)}
              onTouchStart={(e) => {
                setScrubbing(true);
                handleSeek(e);
              }}
              onTouchMove={(e) => {
                handleSeek(e);
                revealSeekBar();
              }}
              onTouchEnd={() => setScrubbing(false)}
            >
              <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/40" />
              <div
                className="pointer-events-none absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-white"
                style={{ width: `${seekProgress}%` }}
              />
              <input type="range" aria-label="Seek feed video" data-testid="feed-video-seek"
                className="absolute inset-0 h-5 w-full cursor-pointer opacity-0" min={0} max={100} step={0.1}
                value={Math.min(100, seekProgress)} onPointerDown={e => { e.stopPropagation(); setScrubbing(true); revealSeekBar(); }}
                onPointerUp={e => { e.stopPropagation(); setScrubbing(false); }}
                onClick={e => e.stopPropagation()}
                onChange={e => { const v = videoRef.current; if (!v || !Number.isFinite(v.duration)) return; v.currentTime = v.duration * Number(e.target.value) / 100; setSeekProgress(Number(e.target.value)); syncSoundToVideo(); revealSeekBar(); }} />
            </div>
          </div>
        </>
      )}

      {isImage ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageTierFailed ? post.attachments![0] : tierImageUrl(post.attachments![0], post.imageResolution)}
            onError={() => setImageTierFailed(true)}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
        </>
      ) : !isVideo && isPoll ? (
        <div className="absolute inset-0 flex items-center justify-center p-6" style={{ background: `linear-gradient(160deg, ${stringToColor(post.uid)}, #0c0a08)` }}>
          <div className="w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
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

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />

      {/* ---------------------------- Double-tap heart burst ---------------------------- */}
      {likeBurst && (
        <Heart
          key={likeBurst.key}
          className="like-burst pointer-events-none absolute h-24 w-24 fill-clay text-clay drop-shadow-2xl"
          style={{ left: likeBurst.x - 48, top: likeBurst.y - 48 }}
        />
      )}

      {/* ---------------------------- Bottom-left info ---------------------------- */}
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4 pb-6 sm:p-6">
        <div className="min-w-0 flex-1 text-ivory" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-2">
            <Link href={profileHref} onClick={handleVisitProfile} className="shrink-0">
              <Avatar uid={post.uid} photoURL={post.photoURL} displayName={post.displayName} size={36} className="border-2 border-white/80" />
            </Link>
            <Link href={profileHref} onClick={handleVisitProfile} className="flex min-w-0 items-center gap-1 font-syne text-sm font-semibold text-ivory">
              <span className="truncate">{post.displayName}</span>
              <VerificationBadge user={post} size={14} />
              <PlatinumBadge isPlatinum={post.isPlatinum} className="h-3.5 w-3.5" />
              <BirthdayBadge birthday={post.authorBirthday} size={14} />
            </Link>
            <span className="shrink-0 font-noto text-xs text-ivory/60">· {formatPostTimestamp(post.createdAt)}</span>
            {!isOwnPost && !isFollowing && (
              <div className="shrink-0">
                <FollowButton targetUid={post.uid} hideCount />
              </div>
            )}
          </div>

          {!isPoll && (
            <button
              type="button"
              onClick={() => setCaptionExpanded((v) => !v)}
              className={`mt-2 max-w-[85vw] text-left font-noto text-sm text-ivory/95 sm:max-w-sm ${captionExpanded ? "" : "line-clamp-2"}`}
            >
              <MentionText text={post.content} />
            </button>
          )}

          {post.soundTitle && (
            <p className="mt-2 flex items-center gap-1.5 truncate font-noto text-xs text-ivory/80">
              🎵 {post.soundTitle} {post.soundArtist ? `— ${post.soundArtist}` : ""}
            </p>
          )}
        </div>

        {/* ---------------------------- Right action stack ---------------------------- */}
        <div className="flex shrink-0 flex-col items-center gap-4" onClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={handleLike} disabled={!user} className="flex flex-col items-center gap-1">
            <span className={`flex h-11 w-11 items-center justify-center rounded-full bg-black/30 backdrop-blur ${liked ? "text-clay" : "text-white"}`}>
              <Heart className={`h-6 w-6 ${liked ? "fill-clay" : ""}`} />
            </span>
            <span className="font-syne text-[11px] font-semibold text-white drop-shadow">{likes.length}</span>
          </button>

          <button type="button" onClick={() => setCommentsOpen(true)} className="flex flex-col items-center gap-1">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/30 text-white backdrop-blur">
              <MessageCircle className="h-6 w-6" />
            </span>
            <span className="font-syne text-[11px] font-semibold text-white drop-shadow">{post.commentCount}</span>
          </button>

          <button type="button" onClick={() => setShareOpen(true)} className="flex flex-col items-center gap-1">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/30 text-white backdrop-blur">
              <Share2 className="h-6 w-6" />
            </span>
            <span className="font-syne text-[11px] font-semibold text-white drop-shadow">{post.shareCount ?? 0}</span>
          </button>

          <button type="button" onClick={handleToggleSave} disabled={savingBookmark} className="flex flex-col items-center gap-1">
            <span className={`flex h-11 w-11 items-center justify-center rounded-full bg-black/30 backdrop-blur ${saved ? "text-gold" : "text-white"}`}>
              <Bookmark className={`h-6 w-6 ${saved ? "fill-gold" : ""}`} />
            </span>
          </button>

          {!isOwnPost && (
            <button type="button" onClick={() => setTipOpen(true)} disabled={!user} className="flex flex-col items-center gap-1">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/30 text-white backdrop-blur">
                <Coins className="h-6 w-6" />
              </span>
              {tipCount > 0 && <span className="font-syne text-[11px] font-semibold text-white drop-shadow">{tipCount}</span>}
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="More options"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-black/30 text-white backdrop-blur"
            >
              <MoreHorizontal className="h-6 w-6" />
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                <div className="absolute bottom-full right-0 z-50 mb-2 w-48 overflow-hidden rounded-xl bg-[#232323] p-1.5 shadow-2xl">
                  {isOwnPost ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setBoostOpen(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left font-noto text-sm text-clay2 hover:bg-white/10"
                      >
                        <Sparkles className="h-4 w-4" /> Boost this post
                      </button>
                      <button
                        type="button"
                        onClick={handleTogglePin}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left font-noto text-sm text-white hover:bg-white/10"
                      >
                        {isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                        {isPinned ? "Unpin from Profile" : "Pin to Profile"}
                      </button>
                      <button
                        type="button"
                        onClick={handleDelete}
                        disabled={deleting}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left font-noto text-sm text-clay2 hover:bg-white/10"
                      >
                        <Trash2 className="h-4 w-4" /> Delete post
                      </button>
                    </>
                  ) : (
                    <div className="px-1 py-1">
                      <button type="button" onClick={() => { onNotInterested?.(); setMenuOpen(false); }} className="mb-2 w-full rounded-lg px-3 py-2 text-left text-sm text-white hover:bg-white/10">Not interested · Show less like this</button>
                      <ReportButton targetType="post" targetId={post.id} targetUserId={post.uid} label="Report post" />
                    </div>
                  )}
                  {isVideo && (
                    <div className="mt-2 border-t border-white/15 px-2 pt-2">
                      <p className="mb-2 font-noto text-[10px] text-white/60">Playback speed</p>
                      <div className="mb-2 flex gap-1">
                        {[0.75, 1, 1.25, 1.5, 2].map(rate => (
                          <button type="button" key={rate} onClick={() => { setSpeed(rate); setMenuOpen(false); }}
                            aria-label={`Playback speed ${rate}x`}
                            className={`flex-1 rounded-full py-1 font-mono text-[10px] ${speed === rate ? "bg-white text-black" : "bg-white/10 text-white"}`}>{rate}×</button>
                        ))}
                      </div>
                      <label className="flex items-center justify-between gap-1 py-2 text-[11px] text-white">
                        Auto scroll <input type="checkbox" checked={autoScroll} onChange={e => setAutoScroll(e.target.checked)} className="accent-clay" />
                      </label>
                      {!post.disableDownloads && post.videoUrl && (
                        <button type="button" className="w-full py-2 text-left text-[11px] text-white hover:text-gold" onClick={() => { void downloadMediaDirect(post.videoUrl!, "ileotaku-video.mp4"); setMenuOpen(false); }}>Download video</button>
                      )}
                      <button type="button" className="w-full py-2 text-left text-[11px] text-white hover:text-gold" onClick={() => {
                        const v = videoRef.current;
                        if (v && "requestPictureInPicture" in v) void v.requestPictureInPicture().catch(() => toast.error("Floating player unavailable."));
                        else toast.error("Your browser does not support floating video.");
                        setMenuOpen(false);
                      }}>Floating player</button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {contextMenu && (
        <>
          <button aria-label="Dismiss video menu" type="button" className="absolute inset-0 z-[55] cursor-default" onClick={e => { e.stopPropagation(); setContextMenu(null); }} />
          <div role="menu" aria-label="Video options" onClick={e => e.stopPropagation()}
            className="absolute z-[56] w-[232px] max-w-[90vw] rounded-2xl border border-white/20 bg-[#242222]/95 p-3 text-white shadow-2xl backdrop-blur-xl"
            style={{ left: contextMenu.x, top: contextMenu.y }}>
            <p className="mb-2 font-syne text-xs text-white/75">Playback speed</p>
            <div className="mb-3 flex gap-1">
              {[0.75, 1, 1.25, 1.5, 2].map(rate =>
                <button type="button" key={rate} onClick={() => setSpeed(rate)} className={`flex-1 rounded-full px-1 py-1.5 font-mono text-[10px] ${speed === rate ? "bg-white text-black" : "bg-white/10 text-white"}`}>{rate}×</button>)}
            </div>
            <label className="mb-2 flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-2 font-noto text-xs hover:bg-white/10">
              Auto scroll to next video
              <input type="checkbox" className="accent-clay" checked={autoScroll} onChange={e => setAutoScroll(e.target.checked)} />
            </label>
            <button type="button" className="w-full rounded-lg px-2 py-2 text-left font-noto text-xs hover:bg-white/10" onClick={() => {
              const v = videoRef.current;
              if (v && "requestPictureInPicture" in v) void v.requestPictureInPicture().catch(() => toast.error("Floating player unavailable."));
              else toast.error("Your browser does not support floating video.");
              setContextMenu(null);
            }}>Floating player</button>
            {!post.disableDownloads && post.videoUrl && (
              <button type="button" onClick={() => { void downloadMediaDirect(post.videoUrl!, "ileotaku-video.mp4"); setContextMenu(null); }}
                className="w-full rounded-lg px-2 py-2 text-left font-noto text-xs hover:bg-white/10">Download video</button>
            )}
            <button type="button" onClick={() => { setShareOpen(true); setContextMenu(null); }} className="w-full rounded-lg px-2 py-2 text-left font-noto text-xs hover:bg-white/10">Share video</button>
            <button type="button" onClick={() => { void navigator.clipboard.writeText(window.location.origin + "/feed/" + post.id).then(() => toast.success("Link copied")).catch(() => toast.error("Couldn't copy link.")); setContextMenu(null); }} className="w-full rounded-lg px-2 py-2 text-left font-noto text-xs hover:bg-white/10">Copy link</button>
            <button type="button" onClick={() => { onNotInterested?.(); setContextMenu(null); }} className="w-full rounded-lg px-2 py-2 text-left font-noto text-xs text-clay2 hover:bg-white/10">Not interested</button>
          </div>
        </>
      )}
      <FeedCommentSheet postId={post.id} postAuthorUid={post.uid} open={commentsOpen} onClose={() => setCommentsOpen(false)} />
      <FeedShareSheet post={post} open={shareOpen} onClose={() => setShareOpen(false)} />
      <TipModal
        open={tipOpen}
        onClose={() => setTipOpen(false)}
        creatorId={post.uid}
        creatorName={post.displayName}
        postId={post.id}
        onTipped={(coins) => setTipCount((c) => c + coins)}
      />
      <BoostModal open={boostOpen} onClose={() => setBoostOpen(false)} postId={post.id} onBoosted={() => {}} />
    </div>
  );
}

export default memo(TikTokFeedItem);

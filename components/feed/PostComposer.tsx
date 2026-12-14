"use client";

import { MATURITY_HELP, MATURITY_LABEL, MATURITY_LEVELS, asMaturity, authorMayRate, type Maturity } from "@/lib/contentRatings";
import { warmImageTier } from "@/lib/mediaQuality";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import toast from "react-hot-toast";
import { AnimatePresence, motion } from "framer-motion";
import {
  BarChart3,
  Crown,
  FileEdit,
  Hash,
  Image as ImageIcon,
  Loader2,
  Megaphone,
  Minus,
  Music,
  Palette,
  Plus,
  Smile,
  Sparkles,
  Trophy,
  Video,
  X,
  Bot,
} from "lucide-react";
import DraftsModal from "./DraftsModal";
import EditingAppBadge from "./EditingAppBadge";
import ResolutionPicker from "./ResolutionPicker";
import SoundPicker from "./SoundPicker";
import SoundClipEditor from "./SoundClipEditor";
import VideoUploader from "./VideoUploader";
import SeriesPicker, { NO_SERIES, type SeriesChoice } from "./SeriesPicker";
import { addPostToSeries, createSeries } from "@/lib/seriesClient";
import { cleanSeriesTitle } from "@/lib/shortSeries";
import { isSuspended, suspensionMessage } from "@/lib/suspension";
import {
  createPost,
  deleteDraft,
  getDrafts,
  getForYouEligibility,
  saveDraft,
  type CreatePostInput,
  type UploadedVideo,
} from "@/lib/creatorFeed";
import { uploadImage } from "@/lib/cloudinary";
import { searchAllCreatorWorks } from "@/lib/publishedSeries";
import { getTrendingTags, type TagStats } from "@/lib/tags";
import { useAuth } from "@/hooks/useAuth";
import type { CreatorPost, CreatorPostType, EditingApp, Sound } from "@/types";
import { getSound } from "@/lib/sounds";
import { isAfterMidnight, unlockSecret } from "@/lib/secrets";

// The full emoji set (search, categories, skin tones) — loaded only when someone opens it.
const EmojiPicker = dynamic(() => import("@/components/ui/EmojiPicker"), { ssr: false });

const MAX_CHARS = 500;
const MAX_IMAGES = 4;

const POST_TYPES: { value: CreatorPostType; label: string; icon: typeof Sparkles }[] = [
  { value: "update", label: "Update", icon: Sparkles },
  { value: "preview", label: "Chapter Preview", icon: ImageIcon },
  { value: "announcement", label: "Announcement", icon: Megaphone },
  { value: "milestone", label: "Milestone", icon: Trophy },
  { value: "poll", label: "Poll", icon: BarChart3 },
  { value: "fanart", label: "Fan Art", icon: Palette },
];

const POLL_DURATIONS: { label: string; hours: number | null }[] = [
  { label: "24 hours", hours: 24 },
  { label: "3 days", hours: 72 },
  { label: "7 days", hours: 168 },
  { label: "No expiry", hours: null },
];

const EDITING_APP_OPTIONS: { value: EditingApp | ""; label: string }[] = [
  { value: "", label: "Prefer not to say" },
  { value: "capcut", label: "CapCut" },
  { value: "alightmotion", label: "Alight Motion" },
  { value: "aftereffects", label: "After Effects" },
  { value: "premiere", label: "Premiere Pro" },
  { value: "other", label: "Other" },
];

type MediaKind = "none" | "photo" | "video";

interface LocalImage {
  file?: File;
  preview: string;
  /** Set when this image already lives in Cloudinary (kept from a resumed draft) — skips re-upload. */
  url?: string;
}

export interface PostComposerProps {
  onPosted?: () => void;
  /** Controlled mode — the caller owns its own trigger button(s) and open state (FeedClient.tsx's
   * "Create" buttons; the TikTok-style vertical feed already has its own floating "+", positioned
   * to clear each video's like/comment/share rail — a SEPARATE floating trigger of this component's
   * own would collide with it). Omit both for uncontrolled/inline use (ProfilePostsTab,
   * CreatorFeedTab): a plain "Share an update..." bar manages its own open state instead. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Missing Features sprint, Part 13 — pre-tags a series and pre-selects the Fan Art post type,
   * for the "Submit Fan Art" link on a series' Fan Art tab. */
  initialMediaKind?: "video";
  /** "Use this sound" from a sound page: open with this sound already selected. */
  initialSoundId?: string;
  /** Duet/Stitch: the recorded clip, the post it remixes, and an opening caption. */
  initialVideoFile?: { file: File; duration?: number };
  initialRemix?: import("@/types").RemixOf;
  initialContent?: string;
  initialFanArtSeries?: { id: string; title: string };
  /** Opened from the AI Shorts tab: "Made with AI" starts switched on. */
  initialAiGenerated?: boolean;
}

/**
 * TikTok-style create flow: a floating "+" opens a full-screen sheet on mobile (a centered
 * max-w-lg card on desktop — same tree, just a different resting size/position for the panel),
 * with a fixed bottom toolbar (photo/video/sound/hashtag/emoji), a post-type chip row, a drafts
 * button with a live count badge, and a character counter that turns red past 450/500. Beta
 * feedback: "The feed create modal is ass... redesign the UI make it like tiktok's."
 *
 * Everything below the presentation layer — posting, drafts, resolution charges, badges — is
 * unchanged from before this redesign.
 */
export default function PostComposer({ onPosted, open, onOpenChange, initialFanArtSeries, initialMediaKind, initialSoundId, initialVideoFile, initialRemix, initialContent, initialAiGenerated }: PostComposerProps) {
  const { user, profile } = useAuth();
  const controlled = open !== undefined;
  const [internalExpanded, setInternalExpanded] = useState(false);
  const expanded = controlled ? open : internalExpanded;
  function setExpanded(next: boolean) {
    if (onOpenChange) onOpenChange(next);
    if (!controlled) setInternalExpanded(next);
  }
  const [content, setContent] = useState("");
  const [discardConfirm, setDiscardConfirm] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [type, setType] = useState<CreatorPostType>("update");
  const [mediaKind, setMediaKind] = useState<MediaKind>("none");
  const [images, setImages] = useState<LocalImage[]>([]);
  const [imageResolution, setImageResolution] = useState<CreatorPost["imageResolution"]>("standard");
  const [video, setVideo] = useState<UploadedVideo | null>(null);
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoResolution, setVideoResolution] = useState<CreatorPost["videoResolution"]>("480p");
  const [editingApp, setEditingApp] = useState<EditingApp | "">("");
  // null = follow how the composer was opened (on from the AI Shorts tab); otherwise the creator's choice.
  const [aiChoice, setAiChoice] = useState<boolean | null>(null);
  const aiGenerated = aiChoice ?? initialAiGenerated === true;
  const [maturity, setMaturity] = useState<Maturity>("general");
  const [seriesChoice, setSeriesChoice] = useState<SeriesChoice>(NO_SERIES);
  const [sound, setSound] = useState<Sound | null>(null);
  const [soundStartSec, setSoundStartSec] = useState(0);
  const [soundEndSec, setSoundEndSec] = useState<number | undefined>(undefined);
  const [soundPickerOpen, setSoundPickerOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftCount, setDraftCount] = useState(0);
  const [posting, setPosting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [trendingTags, setTrendingTags] = useState<TagStats[]>([]);
  const [tagQuery, setTagQuery] = useState<string | null>(null);
  // Missing Features sprint, Part 9 — poll posts.
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  const [pollDurationHours, setPollDurationHours] = useState<number | null>(24);
  // Missing Features sprint, Part 13 — fan art posts.
  const [fanArtQuery, setFanArtQuery] = useState("");
  const [fanArtResults, setFanArtResults] = useState<{ id: string; title: string }[]>([]);
  const [taggedSeries, setTaggedSeries] = useState<{ id: string; title: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!videoBusy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [videoBusy]);

  useEffect(() => { if (open && (initialMediaKind || initialVideoFile)) setMediaKind("video"); }, [open, initialMediaKind, initialVideoFile]);
  const initialContentApplied = useRef(false);
  useEffect(() => {
    if (!open || !initialContent || initialContentApplied.current) return;
    initialContentApplied.current = true;
    setContent((c) => c || initialContent);
  }, [open, initialContent]);
  useEffect(() => {
    if (!open || !initialSoundId) return;
    let active = true;
    void getSound(initialSoundId).then((picked) => {
      if (!active || !picked) return;
      setSound(picked);
      setSoundStartSec(0);
      setSoundEndSec(undefined);
    });
    return () => { active = false; };
  }, [open, initialSoundId]);

  function refreshDraftCount() {
    if (user) getDrafts(user.uid).then((d) => setDraftCount(d.length)).catch(() => {});
  }

  useEffect(() => {
    if (expanded) refreshDraftCount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  useEffect(() => {
    if (initialFanArtSeries) {
      setType("fanart");
      setTaggedSeries(initialFanArtSeries);
    }
  }, [initialFanArtSeries]);

  // Beta feedback: "hashtag suggestions while typing." Loaded once the composer opens rather than
  // per-keystroke — 8 trending tags is cheap enough to just hold in state and filter client-side.
  useEffect(() => {
    if (expanded) getTrendingTags(8).then(setTrendingTags);
  }, [expanded]);

  // Missing Features sprint, Part 13 — fan art's required series tagger.
  useEffect(() => {
    if (type !== "fanart" || !fanArtQuery.trim()) {
      setFanArtResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchAllCreatorWorks(fanArtQuery).then((results) => {
        if (!cancelled) setFanArtResults(results.slice(0, 6));
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [type, fanArtQuery]);

  /** Finds the `#partial` token (if any) the cursor is currently inside, so the dropdown can filter
   * trending tags by prefix and know exactly what span to replace on selection. */
  function currentHashtagQuery(text: string, cursor: number): string | null {
    const upToCursor = text.slice(0, cursor);
    const match = upToCursor.match(/#(\w*)$/);
    return match ? match[1].toLowerCase() : null;
  }

  function handleContentChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const next = e.target.value.slice(0, MAX_CHARS);
    setContent(next);
    setTagQuery(currentHashtagQuery(next, e.target.selectionStart ?? next.length));
  }

  function selectTag(tag: string) {
    const el = textareaRef.current;
    const cursor = el?.selectionStart ?? content.length;
    const upToCursor = content.slice(0, cursor);
    const start = upToCursor.search(/#\w*$/);
    if (start === -1) return;
    const next = (content.slice(0, start) + `#${tag} ` + content.slice(cursor)).slice(0, MAX_CHARS);
    setContent(next);
    setTagQuery(null);
    requestAnimationFrame(() => el?.focus());
  }

  const matchingTags =
    tagQuery !== null ? trendingTags.filter((t) => t.tag.startsWith(tagQuery)).slice(0, 8) : [];

  // Beta feedback: "everyone can post on feed" — reach is decided by the server ranker (lib/server/feedRanker.ts), not by a role gate.
  const canPost = profile?.isBanned !== true;
  if (!user || !profile || !canPost) return null;

  const displayName = profile.displayName ?? user.displayName ?? "Creator";
  const isPlatinum = profile.isPlatinum === true;
  const forYouEligible = getForYouEligibility(profile);

  function resetComposer() {
    setDiscardConfirm(false);
    setAiChoice(null);
    setMaturity("general");
    setSeriesChoice(NO_SERIES);
    setPreviewMode(false);
    setContent("");
    setType("update");
    setMediaKind("none");
    images.forEach((img) => {
      if (!img.url) URL.revokeObjectURL(img.preview);
    });
    setImages([]);
    setImageResolution("standard");
    setVideo(null);
    setVideoResolution("480p");
    setEditingApp("");
    setSound(null);
    setSoundStartSec(0);
    setSoundEndSec(undefined);
    setDraftId(null);
    setEmojiOpen(false);
    setExpanded(false);
  }

  function requestClose() {
    if (posting || savingDraft || videoBusy) return;
    if (content.trim() || images.length || video || pollOptions.some((option) => option.trim())) {
      setDiscardConfirm(true);
      return;
    }
    resetComposer();
  }

  function insertAtCursor(snippet: string) {
    const el = textareaRef.current;
    if (!el) {
      setContent((c) => (c + snippet).slice(0, MAX_CHARS));
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const next = (content.slice(0, start) + snippet + content.slice(end)).slice(0, MAX_CHARS);
    setContent(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  }

  function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      toast.error(`You can attach up to ${MAX_IMAGES} images.`);
      e.target.value = "";
      return;
    }
    const next = files.slice(0, room).map((file) => ({ file, preview: URL.createObjectURL(file) }));
    setImages((prev) => [...prev, ...next]);
    e.target.value = "";
  }

  function removeImage(index: number) {
    setImages((prev) => {
      const img = prev[index];
      if (!img.url) URL.revokeObjectURL(img.preview);
      return prev.filter((_, i) => i !== index);
    });
  }

  function handlePhotoTap() {
    if (videoBusy) return;
    setMediaKind("photo");
    if (images.length < MAX_IMAGES) fileInputRef.current?.click();
  }

  /** Uploads any not-yet-uploaded local images and returns the full attachment URL list (kept +
   * newly uploaded, in their current order) — shared by both Save Draft and Post so a draft
   * never loses an image just because it wasn't published yet. */
  async function uploadPendingImages(): Promise<string[]> {
    return Promise.all(
      images.map(async (img) => {
        if (img.url) return img.url;
        const { secureUrl } = await uploadImage(img.file!, `feed/images/${user!.uid}`);
        return secureUrl;
      })
    );
  }

  function buildBadges() {
    return {
      isVerified: profile!.isVerified,
      isPlatinum: profile!.isPlatinum,
      isFoundingCreator: profile!.foundingCreator,
      isPublisher: profile!.isPublisher,
      isFounder: profile!.isFounder,
      verifiedType: profile!.verifiedType,
      isAdmin: profile!.isAdmin,
      disableDownloads: profile!.disableDownloads,
      birthday: profile!.birthday,
    };
  }

  async function handlePost() {
    if (!user || !profile) return;
    if (videoBusy) { toast.error("Finish editing or uploading your video first."); return; }
    if (isSuspended(profile)) {
      toast.error(suspensionMessage(profile));
      return;
    }
    if (videoBusy) { toast.error("Finish or cancel your clip edit first."); return; }
    const trimmed = content.trim();
    if (!trimmed) {
      toast.error(type === "poll" ? "Write a poll question first." : "Write something before posting.");
      return;
    }
    const filledPollOptions = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (type === "poll" && filledPollOptions.length < 2) {
      toast.error("A poll needs at least 2 options.");
      return;
    }
    if (type === "fanart" && !taggedSeries) {
      toast.error("Tag the series this fan art is for.");
      return;
    }
    if (type === "fanart" && images.length === 0) {
      toast.error("Fan art needs an image.");
      return;
    }
    if (!profile.isPlatinum && ((mediaKind === "photo" && (imageResolution === "4k" || imageResolution === "2k")) || (mediaKind === "video" && (videoResolution === "4k" || videoResolution === "2k")))) {
      toast.error("2K and 4K delivery require Platinum.");
      return;
    }
    if (mediaKind === "video" && videoResolution !== "480p" && video?.sourceShortEdge && video.sourceShortEdge < ({ "480p": 480, "720p": 720, "1080p": 1080, "2k": 1440, "4k": 2160 }[videoResolution ?? "480p"] * 0.92)) {
      toast.error("This video does not contain enough native detail for the selected resolution.");
      return;
    }
    setPosting(true);
    try {
      const attachments = mediaKind === "photo" ? await uploadPendingImages() : [];

      // Master sprint Part A: every resolution is free — the two chargeForResolution() gates that
      // used to sit here (and could fail the post outright on an insufficient balance) are gone.

      const input: CreatePostInput = {
        uid: user.uid,
        displayName,
        photoURL: profile.photoURL,
        content: trimmed,
        type,
        badges: buildBadges(),
        handle: profile.handle,
        sound,
        soundStartSec,
        soundEndSec,
        attachments,
        imageResolution: mediaKind === "photo" ? imageResolution : undefined,
        videoUrl: mediaKind === "video" ? video?.url : undefined,
        videoPosterUrl: mediaKind === "video" ? video?.posterUrl : undefined,
        videoCoverUrl: mediaKind === "video" ? video?.coverUrl : undefined,
        videoDuration: mediaKind === "video" ? video?.duration : undefined,
        videoSourceShortEdge: mediaKind === "video" ? video?.sourceShortEdge : undefined,
        videoResolution: mediaKind === "video" ? videoResolution : undefined,
        videoPublicId: mediaKind === "video" ? video?.publicId : undefined,
        editingApp: mediaKind === "video" ? (editingApp || null) : undefined,
        aiGenerated: aiGenerated || undefined,
        maturity,
        forYouEligible,
        pollOptions: type === "poll" ? filledPollOptions.slice(0, 4) : undefined,
        expiresAt:
          type === "poll" && pollDurationHours !== null
            ? new Date(Date.now() + pollDurationHours * 3_600_000).toISOString()
            : undefined,
        taggedSeriesId: type === "fanart" ? taggedSeries?.id : undefined,
        taggedSeriesTitle: type === "fanart" ? taggedSeries?.title : undefined,
        remixOf: mediaKind === "video" ? initialRemix : undefined,
      };
      // Have Cloudinary build the AI-enhanced / resized versions now so the post is ready when it's first seen.
      if (mediaKind === "photo") attachments.forEach((u) => warmImageTier(u, imageResolution));

      if (mediaKind === "video" && !video?.url) {
        toast.error("Wait for the video to finish uploading first.");
        setPosting(false);
        return;
      }
      const newSeriesName = cleanSeriesTitle(seriesChoice.newTitle);
      if (mediaKind === "video" && seriesChoice.seriesId === "new" && !newSeriesName.ok) {
        toast.error(newSeriesName.error);
        setPosting(false);
        return;
      }

      const postId = await createPost(input);
      if (mediaKind === "video" && seriesChoice.seriesId) await attachToSeries(postId);
      if (isAfterMidnight()) void unlockSecret("night-creator");
      if (draftId) await deleteDraft(user.uid, draftId);
      toast.success(maturity === "explicit" ? "Posted. It stays hidden until a moderator approves it." : "Posted! 🔥");
      resetComposer();
      onPosted?.();
    } catch (error) {
      // Surfaces the actual failure (e.g. Firestore's "Missing or insufficient permissions")
      // instead of a generic message — this exact spot was reported hard to diagnose for a
      // non-admin account with no detail to go on.
      toast.error(error instanceof Error ? error.message : "Couldn't publish your post. Please try again.");
    } finally {
      setPosting(false);
    }
  }

  /** The post is already live at this point, so a series failure is reported but never undoes it. */
  async function attachToSeries(postId: string) {
    try {
      let seriesId = seriesChoice.seriesId;
      if (seriesId === "new") {
        const created = await createSeries({ title: seriesChoice.newTitle.trim(), aiGenerated });
        seriesId = created.id;
      }
      const part = await addPostToSeries(seriesId, postId);
      toast.success(`Added as Part ${part} of your series`);
    } catch (error) {
      toast.error(`Posted, but couldn't add it to the series: ${error instanceof Error ? error.message : "try again from the post"}`);
    }
  }

  async function handleSaveDraft() {
    if (videoBusy) { toast.error("Finish your video edit before saving the post draft."); return; }
    if (!user || !profile) return;
    if (videoBusy) { toast.error("Finish or cancel your clip edit first."); return; }
    if (!content.trim() && mediaKind === "none") {
      toast.error("Write something or attach media before saving a draft.");
      return;
    }
    setSavingDraft(true);
    try {
      const attachments = mediaKind === "photo" ? await uploadPendingImages() : [];
      const newId = await saveDraft(user.uid, {
        draftId: draftId ?? undefined,
        uid: user.uid,
        displayName,
        photoURL: profile.photoURL,
        content: content.trim(),
        type,
        badges: buildBadges(),
        handle: profile.handle,
        sound,
        soundStartSec,
        soundEndSec,
        attachments,
        imageResolution: mediaKind === "photo" ? imageResolution : undefined,
        videoUrl: mediaKind === "video" ? video?.url : undefined,
        videoPosterUrl: mediaKind === "video" ? video?.posterUrl : undefined,
        videoCoverUrl: mediaKind === "video" ? video?.coverUrl : undefined,
        videoDuration: mediaKind === "video" ? video?.duration : undefined,
        videoSourceShortEdge: mediaKind === "video" ? video?.sourceShortEdge : undefined,
        videoResolution: mediaKind === "video" ? videoResolution : undefined,
        videoPublicId: mediaKind === "video" ? video?.publicId : undefined,
        editingApp: mediaKind === "video" ? (editingApp || null) : undefined,
        aiGenerated: aiGenerated || undefined,
        maturity,
        forYouEligible,
      });
      setDraftId(newId);
      toast.success("Draft saved.");
      refreshDraftCount();
    } catch {
      toast.error("Couldn't save this draft.");
    } finally {
      setSavingDraft(false);
    }
  }

  function handleResumeDraft(draft: CreatorPost) {
    setDraftId(draft.id);
    setContent(draft.content ?? "");
    setType(draft.type ?? "update");
    setImages((draft.attachments ?? []).map((url) => ({ preview: url, url })));
    setImageResolution(draft.imageResolution ?? "standard");
    setEditingApp(draft.editingApp ?? "");
    setAiChoice(draft.aiGenerated === true);
    setMaturity(asMaturity(draft.maturity));
    setVideoResolution(draft.videoResolution ?? "480p");
    setVideo(
      draft.videoUrl
        ? { url: draft.videoUrl, posterUrl: draft.videoPosterUrl ?? "", coverUrl: draft.videoCoverUrl, duration: draft.videoDuration ?? 0, sourceShortEdge: draft.videoSourceShortEdge, publicId: draft.videoPublicId ?? "" }
        : null
    );
    setMediaKind(draft.mediaType === "video" ? "video" : draft.mediaType === "image" || draft.mediaType === "images" ? "photo" : "none");
    // Reconstructed from the draft's own denormalized soundXxx fields, not a fresh lookup — good
    // enough to publish with (createPost only ever reads id/title/url/source/duration off this),
    // even though a couple of fields here are best-effort filler rather than the real Sound doc.
    setSoundStartSec(draft.soundStartSec ?? 0);
    setSoundEndSec(draft.soundEndSec);
    setSound(
      draft.soundId
        ? ({
            id: draft.soundId,
            title: draft.soundTitle ?? "",
            titleLower: (draft.soundTitle ?? "").toLowerCase(),
            url: draft.soundUrl ?? "",
            duration: draft.soundDuration ?? null,
            source: draft.soundSource ?? "direct_upload",
            usageCount: 0,
            uploadedBy: draft.uid,
            uploaderName: draft.displayName,
            uploaderHandle: draft.handle ?? draft.uid,
            isPublic: true,
            createdAt: draft.createdAt,
          } as Sound)
        : null
    );
    setDraftsOpen(false);
    setExpanded(true);
  }

  const charsUsed = content.length;
  const suspended = isSuspended(profile);

  return (
    <>
      {/* Uncontrolled/inline use (Profile's Posts tab, the creator dashboard's Feed tab) gets a
          plain trigger bar — the TikTok-style vertical feed instead passes `open`/`onOpenChange`
          and supplies its own "Create" buttons (see FeedClient.tsx), so nothing renders here. */}
      {!controlled && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="w-full rounded-full border border-muted2 bg-bg3 px-4 py-2.5 text-left font-noto text-sm text-muted transition-colors hover:border-clay"
        >
          Share an update...
        </button>
      )}

      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[210] flex items-end justify-center bg-black/80 sm:items-center"
            onClick={requestClose}
          >
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 30, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              className="flex h-[100dvh] w-full flex-col bg-bg sm:h-[92dvh] sm:max-h-[92dvh] sm:max-w-4xl sm:rounded-2xl"
            >
              {/* ---- Top row ---- */}
              <div className="flex shrink-0 items-center justify-between border-b border-bg4 px-4 py-3">
                <button type="button" onClick={requestClose} aria-label="Close" className="text-text hover:text-clay2">
                  <X className="h-5 w-5" />
                </button>
                <div className="flex items-center gap-3"><p className="font-cinzel text-sm text-text">Create post</p><button type="button" onClick={() => setPreviewMode((current) => !current)} className="rounded-full border border-bg4 px-3 py-1 font-noto text-xs text-muted hover:text-text">{previewMode ? "Edit" : "Preview"}</button></div>
                <button
                  type="button"
                  onClick={handlePost}
                  disabled={posting || savingDraft || videoBusy || !content.trim() || suspended}
                  title={suspended ? suspensionMessage(profile) : undefined}
                  className="rounded-full bg-clay px-4 py-1.5 font-syne text-sm font-semibold text-ivory disabled:opacity-40"
                >
                  {posting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Post"}
                </button>
              </div>

              {discardConfirm && (
                <div role="alertdialog" aria-modal="true" aria-label="Discard post" className="border-b border-clay/30 bg-bg3 p-4">
                  <p className="mb-3 font-noto text-sm text-text">Discard this post? Unsaved changes will be lost.</p>
                  <div className="flex flex-wrap gap-3">
                    <button type="button" className="rounded-lg border border-bg4 px-3 py-2 text-xs text-text" onClick={() => setDiscardConfirm(false)}>Keep editing</button>
                    <button type="button" className="rounded-lg bg-clay px-3 py-2 text-xs font-semibold text-ivory" onClick={resetComposer}>Discard post</button>
                  </div>
                </div>
              )}
              {previewMode && (
                <section aria-label="Post preview" className="border-b border-bg4 bg-bg2 px-6 py-4">
                  <p className="mb-2 font-syne text-xs font-semibold text-gold">Post preview</p>
                  <p className="whitespace-pre-wrap break-words font-noto text-sm leading-relaxed text-text">{content || "Your caption will appear here…"}</p>
                  {images.length > 0 && <p className="mt-2 text-xs text-muted">{images.length} photo(s) attached</p>}
                  {video && <p className="mt-2 text-xs text-muted">Video attached</p>}
                </section>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-8">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setDraftsOpen(true)}
                    className="relative flex items-center gap-1.5 font-noto text-xs text-muted hover:text-clay2"
                  >
                    <FileEdit className="h-3.5 w-3.5" /> Drafts
                    {draftCount > 0 && (
                      <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-clay px-1 font-noto text-[10px] font-semibold text-ivory">
                        {draftCount}
                      </span>
                    )}
                  </button>
                  <span className={`font-noto text-xs ${charsUsed >= 450 ? "font-semibold text-clay2" : "text-muted"}`}>
                    {charsUsed}/{MAX_CHARS}
                  </span>
                </div>

                {/* Role banner — For You eligibility + resolution-monetization framing. */}
                <div className="mt-3 rounded-lg border border-bg4 bg-bg3 px-3 py-2 font-noto text-[11px] text-muted">
                  {isPlatinum ? (
                    <span className="flex items-center gap-1.5 text-gold">
                      <Crown className="h-3.5 w-3.5" /> Platinum: your posts are eligible for For You and every
                      resolution tier is free.
                    </span>
                  ) : forYouEligible ? (
                    <span>Your posts are eligible to appear in For You. Boost a post or go Platinum for extra reach.</span>
                  ) : (
                    <span>Your posts appear in Following, but aren&apos;t yet eligible for the algorithmic For You feed.</span>
                  )}
                </div>

                <div className="relative">
                  <textarea
                    ref={textareaRef}
                    autoFocus
                    value={content}
                    onChange={handleContentChange}
                    onBlur={() => setTimeout(() => setTagQuery(null), 150)}
                    placeholder="What's on your mind?"
                    rows={6}
                    className="mt-3 w-full resize-none border-0 bg-transparent font-noto text-lg text-text placeholder:text-muted focus:outline-none focus:ring-0"
                  />
                  {tagQuery !== null && matchingTags.length > 0 && (
                    <div className="glass absolute left-0 top-full z-20 mt-1 w-56 overflow-hidden rounded-xl py-1 shadow-xl">
                      {matchingTags.map((t) => (
                        <button
                          key={t.tag}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => selectTag(t.tag)}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                        >
                          <span className="flex items-center gap-1 text-gold">
                            <Hash className="h-3.5 w-3.5" /> {t.tag}
                          </span>
                          <span className="font-noto text-[10px] text-muted">{t.postCount.toLocaleString()} posts</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5 overflow-x-auto">
                  {POST_TYPES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      onClick={() => setType(t.value)}
                      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 font-noto text-xs transition-colors ${
                        type === t.value ? "border-clay bg-clay/15 text-clay2" : "border-muted2 bg-bg3 text-muted hover:border-clay"
                      }`}
                    >
                      <t.icon className="h-3.5 w-3.5" /> {t.label}
                    </button>
                  ))}
                </div>

                {type === "poll" && (
                  <div className="mt-3 flex flex-col gap-2 rounded-xl border border-bg4 bg-bg3 p-3">
                    <p className="font-syne text-xs font-semibold text-muted">Poll options</p>
                    {pollOptions.map((opt, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={opt}
                          onChange={(e) =>
                            setPollOptions((prev) => prev.map((o, idx) => (idx === i ? e.target.value.slice(0, 80) : o)))
                          }
                          placeholder={`Option ${i + 1}`}
                          className="input-base flex-1"
                        />
                        {pollOptions.length > 2 && (
                          <button
                            type="button"
                            onClick={() => setPollOptions((prev) => prev.filter((_, idx) => idx !== i))}
                            aria-label="Remove option"
                            className="text-muted hover:text-clay2"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                    {pollOptions.length < 4 && (
                      <button
                        type="button"
                        onClick={() => setPollOptions((prev) => [...prev, ""])}
                        className="flex items-center gap-1.5 self-start font-noto text-xs text-gold hover:underline"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add option
                      </button>
                    )}
                    <div>
                      <p className="mb-1.5 font-syne text-xs font-semibold text-muted">Duration</p>
                      <div className="flex flex-wrap gap-1.5">
                        {POLL_DURATIONS.map((d) => (
                          <button
                            key={d.label}
                            type="button"
                            onClick={() => setPollDurationHours(d.hours)}
                            className={`rounded-full border px-3 py-1 font-noto text-xs ${
                              pollDurationHours === d.hours ? "border-clay bg-clay text-ivory" : "border-muted2 text-muted"
                            }`}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {type === "fanart" && (
                  <div className="mt-3 flex flex-col gap-2 rounded-xl border border-bg4 bg-bg3 p-3">
                    <p className="font-syne text-xs font-semibold text-muted">Tag the series</p>
                    {taggedSeries ? (
                      <div className="flex items-center justify-between rounded-full border border-clay/40 bg-clay/10 px-3 py-1.5">
                        <span className="font-noto text-xs text-text">{taggedSeries.title}</span>
                        <button type="button" onClick={() => setTaggedSeries(null)} aria-label="Remove tagged series" className="text-muted hover:text-clay2">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <input
                          type="text"
                          value={fanArtQuery}
                          onChange={(e) => setFanArtQuery(e.target.value)}
                          placeholder="Search for a series..."
                          className="input-base"
                        />
                        {fanArtResults.length > 0 && (
                          <div className="flex flex-col gap-1">
                            {fanArtResults.map((r) => (
                              <button
                                key={r.id}
                                type="button"
                                onClick={() => {
                                  setTaggedSeries(r);
                                  setFanArtQuery("");
                                  setFanArtResults([]);
                                }}
                                className="rounded-lg px-2.5 py-1.5 text-left font-noto text-xs text-text hover:bg-bg4"
                              >
                                {r.title}
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {images.length === 0 && (
                      <button type="button" onClick={handlePhotoTap} className="flex items-center gap-1.5 self-start font-noto text-xs text-gold hover:underline">
                        <ImageIcon className="h-3.5 w-3.5" /> Add image (required)
                      </button>
                    )}
                  </div>
                )}

                {sound && (
                  <div className="mt-3 flex items-center gap-2 self-start rounded-full border border-clay/40 bg-clay/10 py-1 pl-1 pr-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-clay/20 text-xs">🎵</span>
                    <span className="min-w-0 truncate font-noto text-xs text-text">
                      {sound.title} <span className="text-muted">— @{sound.uploaderHandle}</span>
                    </span>
                    <button type="button" onClick={() => setSound(null)} aria-label="Remove sound" className="shrink-0 text-muted hover:text-clay2">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {sound && <SoundClipEditor src={sound.url} start={soundStartSec} end={soundEndSec} onChange={(start, end) => { setSoundStartSec(start); setSoundEndSec(end); }} />}

                {mediaKind === "photo" && (
                  <div className="mt-3 flex flex-col gap-2">
                    {images.length > 0 && (
                      <div className="grid grid-cols-4 gap-2">
                        {images.map((img, i) => (
                          <div key={img.preview + i} className="group relative aspect-square overflow-hidden rounded-lg bg-bg3">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img loading="lazy" src={img.preview} alt="" className="h-full w-full object-cover" />
                            <button
                              type="button"
                              onClick={() => removeImage(i)}
                              aria-label="Remove image"
                              className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-ivory"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                        {images.length < MAX_IMAGES && (
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="flex aspect-square items-center justify-center rounded-lg border-2 border-dashed border-muted2 text-muted hover:border-clay hover:text-clay2"
                          >
                            <Plus className="h-5 w-5" />
                          </button>
                        )}
                      </div>
                    )}
                    <ResolutionPicker kind="image" value={imageResolution} onChange={setImageResolution} isPlatinum={profile?.isPlatinum === true} />
                  </div>
                )}

                {mediaKind === "video" && (
                  <div className="mt-3 flex flex-col gap-2">
                    <VideoUploader value={video} initialFile={initialVideoFile} onBusyChange={setVideoBusy} onEditingAppChange={setEditingApp} onChange={next => {
                      setVideo(next);
                      if (next?.sourceShortEdge) setVideoResolution(next.sourceShortEdge >= 1000 ? "1080p" : next.sourceShortEdge >= 660 ? "720p" : "480p");
                    }} />
                    {sound && <p className="text-[11px] text-muted">Your selected feed sound replaces the clip&apos;s original audio.</p>}
                    <ResolutionPicker kind="video" value={videoResolution} onChange={setVideoResolution} isPlatinum={profile?.isPlatinum === true} sourceVideoShortEdge={video?.sourceShortEdge} />
                    <div className="flex items-center gap-2">
                      <span className="font-noto text-xs font-semibold text-muted">Edited with</span>
                      <select
                        value={editingApp}
                        onChange={(e) => setEditingApp(e.target.value as EditingApp | "")}
                        className="input-base w-auto py-1 text-xs"
                      >
                        {EDITING_APP_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      {editingApp && <EditingAppBadge app={editingApp} />}
                    </div>
                  </div>
                )}

                <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-bg4 bg-bg3/60 px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={aiGenerated}
                    onChange={(e) => setAiChoice(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#c4622d]"
                  />
                  <span className="flex flex-col">
                    <span className="flex items-center gap-1.5 font-noto text-xs font-semibold text-text"><Bot className="h-3.5 w-3.5 text-gold" /> Made with AI</span>
                    <span className="font-noto text-[11px] text-muted">
                      Adds an &quot;AI-generated&quot; label. AI videos also show in the AI Shorts tab. Turn this on whenever AI made or heavily changed the picture, video or voice.
                    </span>
                  </span>
                </label>

                <fieldset className="mt-3 rounded-xl border border-bg4 bg-bg3/60 px-3 py-2.5" data-testid="post-rating">
                  <legend className="px-1 font-noto text-xs font-semibold text-text">Age rating</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {MATURITY_LEVELS.map((level) => {
                      const locked = !authorMayRate(level, profile);
                      return (
                        <button
                          key={level}
                          type="button"
                          disabled={locked}
                          aria-pressed={maturity === level}
                          onClick={() => setMaturity(level)}
                          title={locked ? "Only creators whose ID we've checked as adults can post explicit content." : MATURITY_HELP[level]}
                          className={`rounded-full px-3 py-1 font-syne text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${maturity === level ? "bg-clay text-white" : "bg-bg4 text-muted hover:text-text"}`}
                        >
                          {MATURITY_LABEL[level]}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1.5 font-noto text-[11px] text-muted">
                    {MATURITY_HELP[maturity]}
                    {maturity !== "general" && " A moderator reviews rated posts, and only a moderator can lower a rating."}
                  </p>
                </fieldset>

                {mediaKind === "video" && user && (
                  <SeriesPicker uid={user.uid} value={seriesChoice} onChange={setSeriesChoice} />
                )}

                {emojiOpen && (
                  <div className="mt-3 rounded-xl border border-bg4">
                    <EmojiPicker
                      onPick={(emoji) => {
                        insertAtCursor(emoji);
                      }}
                    />
                  </div>
                )}

                <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFilesSelected} className="hidden" />
              </div>

              {/* ---- Bottom toolbar (fixed) ---- */}
              <div className="flex shrink-0 items-center justify-between border-t border-bg4 px-4 py-3">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handlePhotoTap}
                    aria-label="Photo"
                    className={`rounded-full p-2.5 transition-transform active:scale-90 ${mediaKind === "photo" ? "bg-clay/15 text-clay2" : "text-muted hover:text-text"}`}
                  >
                    <ImageIcon className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => { if (!videoBusy) setMediaKind((k) => (k === "video" ? "none" : "video")); }}
                    aria-label="Video"
                    className={`rounded-full p-2.5 transition-transform active:scale-90 ${mediaKind === "video" ? "bg-clay/15 text-clay2" : "text-muted hover:text-text"}`}
                  >
                    <Video className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSoundPickerOpen(true)}
                    aria-label="Sound"
                    className={`rounded-full p-2.5 transition-transform active:scale-90 ${sound ? "bg-clay/15 text-clay2" : "text-muted hover:text-text"}`}
                  >
                    <Music className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAtCursor("#")}
                    aria-label="Hashtag"
                    className="rounded-full p-2.5 text-muted transition-transform hover:text-text active:scale-90"
                  >
                    <Hash className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmojiOpen((o) => !o)}
                    aria-label="Emoji"
                    className={`rounded-full p-2.5 transition-transform active:scale-90 ${emojiOpen ? "bg-clay/15 text-clay2" : "text-muted hover:text-text"}`}
                  >
                    <Smile className="h-5 w-5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={posting || savingDraft || videoBusy}
                  className="font-noto text-xs font-semibold text-muted hover:text-clay2 disabled:opacity-40"
                >
                  {savingDraft ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save Draft"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Beta feedback bug: "Sound picker z-index" — the composer's own overlay is z-[210]; both
          of these used the shared Modal's z-100 default, so they rendered BEHIND it and were
          untappable. Same z-[130]/[131]-vs-Modal-z-100 issue found and fixed elsewhere this
          session (see ReportGroupModal.tsx). */}
      <SoundPicker open={soundPickerOpen} onClose={() => setSoundPickerOpen(false)} selected={sound} onSelect={next => { setSound(next); setSoundStartSec(0); setSoundEndSec(undefined); }} zIndex={220} />
      <DraftsModal
        open={draftsOpen}
        onClose={() => {
          setDraftsOpen(false);
          refreshDraftCount();
        }}
        uid={user.uid}
        onResume={handleResumeDraft}
        zIndex={220}
      />
    </>
  );
}

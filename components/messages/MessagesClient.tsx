"use client";
import VideoWallpaper from "./VideoWallpaper";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useUiText } from "@/lib/uiCopy";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import {
  Archive,
  BadgeCheck,
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  Forward,
  ImagePlus,
  Loader2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  BellOff,
  PinOff,
  Phone,
  Plus,
  Reply,
  Search,
  Send,
  Settings,
  ShieldOff,
  Smile,
  Star,
  Trash2,
  Users,
  Video,
  X,
} from "lucide-react";
import BlockButton from "@/components/social/BlockButton";
import { Modal, Skeleton } from "@/components/ui";
import { Avatar } from "@/components/ui/Avatar";
import { PlatinumBadge } from "@/components/ui/Badges";
import { BirthdayBadge } from "@/components/ui/BirthdayBadge";
import { VerificationBadge } from "@/components/ui/VerificationBadge";
import LinkPreviewCard from "@/components/ui/LinkPreviewCard";
import MentionText, { extractFirstUrl } from "@/components/ui/MentionText";
import { Tooltip } from "@/components/ui/Tooltip";
import { isBirthdayToday } from "@/lib/birthday";
import AttachmentTray from "./AttachmentTray";
import GiftSheet from "@/components/gifts/GiftSheet";
import GiftCommentCard from "@/components/gifts/GiftCommentCard";
import { playGift } from "@/components/gifts/GiftFx";
import { playRain } from "@/components/secrets/SecretFx";
import { chatEffectFor } from "@/lib/chatEffects";
import { unlockSecret } from "@/lib/secrets";
import { useCreatorCanEarn } from "@/hooks/useCreatorCanEarn";
import ViewControlledMedia from "./ViewControlledMedia";
import MessageTicks from "./MessageTicks";
import DMSettingsPanel from "./DMSettingsPanel";
import ContactInfoPanel from "./ContactInfoPanel";
import GifPicker from "./GifPicker";
import GroupInfoPanel from "./GroupInfoPanel";
import InAppCamera from "./InAppCamera";
import { useActiveCall } from "@/hooks/useActiveCall";
import { useGroupCall } from "@/hooks/useGroupCall";
import { GROUP_CALL_MAX, isGroupCallLive, subscribeToLiveGroupCalls, type CallUser } from "@/lib/groupCalls";
import { saveSticker } from "@/lib/stickers";
import { checkCameraPermission, checkMicrophonePermission, newCallId, WebRTCCall, type CallKind } from "@/lib/webrtc";
import SharePickerModal, { type SharedManga, type SharedPost } from "./SharePickerModal";
import StickerPicker from "./StickerPicker";
import KeptMessagesPanel from "./KeptMessagesPanel";
import MediaPreviewModal, { type MediaPreviewResult } from "./MediaPreviewModal";
import ForwardMessageModal from "./ForwardMessageModal";
import type { ViewSettingsChoice } from "./ViewSettingsPicker";
import { FlairName } from "@/components/oba/FlairName";
import { downloadMediaDirect } from "@/lib/videoDownload";
import { playIncomingMessageSound } from "@/lib/notificationSounds";
import PendingBubble, { type PendingSend } from "./PendingBubble";
import { VoiceMicButton, VoicePreviewBar, VoiceRecordingBar } from "./VoiceNoteBars";
import { useVoiceNote, type VoiceDraft } from "@/hooks/useVoiceNote";
import { primeVoiceEngine } from "@/lib/voiceEngine";
import { stopVoice } from "@/lib/voicePlayback";
import SwipeToReply from "./SwipeToReply";
import VoiceNowPlaying from "./VoiceNowPlaying";
import InboxSwipeRow from "./InboxSwipeRow";
import { VOICE_MAX_SECONDS_FREE, VOICE_MAX_SECONDS_PLATINUM } from "@/lib/voiceRecorder";
import { MEMBERSHIP_LIMITS, obaActiveNow } from "@/lib/oba";
import { useAuth } from "@/hooks/useAuth";
import { useDMStore } from "@/hooks/useDMStore";
import { getBlockedUsers, isBlockedBy } from "@/lib/blocking";
import { isSuspended, suspensionMessage } from "@/lib/suspension";
import { uploadAnyFile, uploadImage, uploadImageWithProgress, uploadVideo, uploadVoiceNote } from "@/lib/cloudinary";
import { assertVideoWithinLimit, videoTier } from "@/lib/videoLimits";
import { uploadPrivateDM } from "@/lib/privateDMMedia";
import {
  addReaction,
  archiveConversation,
  pinMessage,
  setChatPinned,
  unpinMessage,
  clearConversationForUser,
  createGroup,
  deleteMessage,
  editMessage,
  hideConversationForUser,
  isAwaitingFirstReply,
  keepMessage,
  markAllMessagesSeen,
  markDMRead,
  markViewOnceExpired,
  removeReaction,
  sendDM,
  setTyping,
  startConversation,
  subscribeToConversation,
  subscribeToConversations,
  subscribeToTyping,
  unarchiveConversation,
  unkeepMessage,
  type SendDMOptions,
} from "@/lib/dms";
import { getUserProfile, searchUsers } from "@/lib/firestore";
import { getNowPlayingOnce } from "@/lib/nowPlaying";
import { subscribeToUserStatus, type OnlineStatus } from "@/lib/onlineStatus";
import type { TenorGif } from "@/lib/tenor";
import SpotifyMiniPlayer from "@/components/spotify/SpotifyMiniPlayer";
import { contrastTextColor, formatExactTime, formatInboxTimestamp, formatTime, initials, stringToColor, truncate } from "@/lib/utils";
import type { Conversation, DMMessage, GroupCall, MessageReplyTo, UserProfile } from "@/types";

const MAX_TEXTAREA_HEIGHT = 112; // ~4 lines at this input's font/line-height + padding
/** How long to wait after the last keystroke before clearing our own typing flag. */
const TYPING_CLEAR_DELAY_MS = 2000;
/** Long-press duration (mobile) before the message context menu opens. */
const LONG_PRESS_MS = 450;
// The full emoji set (search, categories, skin tones) — loaded only when someone opens it.
const EmojiPicker = dynamic(() => import("@/components/ui/EmojiPicker"), { ssr: false });
const REACTION_EMOJIS = ["❤️", "🔥", "😂", "😮", "😢", "👏"];
/** Pinned chats at the top of the list. */
const MAX_PINNED_CHATS = 5;
/** Double tap a message to react with this. */
const QUICK_REACTION = "❤️";
/** Messages from one person closer together than this are drawn as one group. */
const GROUP_WINDOW_MS = 3 * 60_000;

/** What a reply quotes when the message has no text. */
function mediaReplyPreview(m: DMMessage): string {
  const secs = m.mediaDuration ? ` (${Math.floor(m.mediaDuration / 60)}:${String(Math.round(m.mediaDuration % 60)).padStart(2, "0")})` : "";
  switch (m.mediaType) {
    case "voice":
      return `🎤 Voice message${secs}`;
    case "image":
      return (m.mediaUrls?.length ?? 0) > 1 ? `📷 ${m.mediaUrls!.length} photos` : "📷 Photo";
    case "video":
      return `🎥 Video${secs}`;
    case "file":
      return `📁 ${m.mediaFileName ?? "File"}`;
    case "gif":
      return "GIF";
    case "sticker":
      return "Sticker";
    default:
      return m.sharedMangaTitle ? `📖 ${m.sharedMangaTitle}` : m.sharedPostId ? "📤 Shared post" : "Message";
  }
}

/** "Online" / "Last seen 3 minutes ago" / "Last seen a while ago" for the thread header. */
function statusLabel(status: OnlineStatus | null): string {
  if (!status) return "";
  if (status.isOnline) return "Online";
  if (!status.lastSeen) return "";
  return `Last seen ${formatTime(status.lastSeen)}`;
}

/** "Today" / "Yesterday" / a weekday name / a short date — for the separators between messages
 * sent on different days, same bucketing every chat app uses. */
function dayLabel(iso: string, locale: string): string {
  const d = new Date(iso);
  const startOf = (dt: Date) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const diffDays = Math.round((startOf(new Date()) - startOf(d)) / 86_400_000);
  if (diffDays === 0 || diffDays === 1) {
    return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-diffDays, "day");
  }
  if (diffDays > 1 && diffDays < 7) return d.toLocaleDateString(locale, { weekday: "long" });
  return d.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    year: diffDays >= 365 ? "numeric" : undefined,
  });
}

/** Full DM page: conversation list + message thread. Protected — redirects to login if signed out. */
export default function MessagesClient() {
  const { user, profile, loading: authLoading } = useAuth();
  const tChat = useTranslations("chat");
  const locale = useLocale();
  const ui = useUiText();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingConvos, setLoadingConvos] = useState(true);
  const [composerDragActive, setComposerDragActive] = useState(false);

  // Beta feedback: "The messages page title should show new messages counter... messages-
  // ileotaku 5". Restores the static title on unmount so it never leaks onto whatever page comes
  // next while that page's own metadata is still mounting in.
  useEffect(() => {
    if (!user) return;
    const totalUnread = conversations
      .filter((c) => !c.archivedBy?.[user.uid])
      .reduce((sum, c) => sum + (c.unreadCounts?.[user.uid] ?? 0), 0);
    document.title = totalUnread > 0 ? `Messages (${totalUnread}) — ÍléOtaku` : "Messages — ÍléOtaku";
    return () => {
      document.title = "ÍléOtaku — Africa's Manga Home";
    };
  }, [conversations, user]);
  const [sidebarQuery, setSidebarQuery] = useState("");
  const [inboxFilter, setInboxFilter] = useState<"all" | "unread" | "groups">("all");
  const sidebarInputRef = useRef<HTMLInputElement>(null);
  // DM Feature Overhaul (Part I): collapsed by default, per the feature spec.
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const highlightedFromLinkRef = useRef<string | null>(null);
  // Beta feedback bug fix: "notification.mp3 not playing when a DM arrives outside the active
  // thread." Mirrors `selectedId` onto the global store GlobalDMListener (app/layout.tsx) reads,
  // so it knows which conversation THIS component's own subscription is already sounding for —
  // and clears it back to null on unmount, so leaving /messages makes every conversation "in
  // the background" again.
  const setActiveConversationId = useDMStore((s) => s.setActiveConversationId);
  useEffect(() => {
    setActiveConversationId(selectedId);
  }, [selectedId, setActiveConversationId]);
  useEffect(() => {
    return () => setActiveConversationId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [otherProfile, setOtherProfile] = useState<UserProfile | null>(null);
  // 5-tier verification overhaul: the sidebar conversation list only denormalizes
  // participantNames/Photos (strings) onto each Conversation — same gap propagateProfileChange
  // already leaves for display-name/photo staleness there, so this follows the same precedent
  // (an on-demand, additive-only cache) rather than a new denormalize-and-propagate write path.
  const [otherParticipantProfiles, setOtherParticipantProfiles] = useState<Map<string, UserProfile>>(new Map());
  const [messages, setMessages] = useState<DMMessage[]>([]);
  const [giftOpen, setGiftOpen] = useState(false);
  const giftConvo = conversations.find((c) => c.id === selectedId);
  const otherCanEarn = useCreatorCanEarn(giftConvo && giftConvo.type !== "group" ? giftConvo.participants.find((id) => id !== user?.uid) : undefined);
  // Gifts and magic words (lib/chatEffects.ts) that land while the chat is open play their
  // animation, for both people; messages already there when the chat opened don't replay.
  const seenGifts = useRef<{ convo: string | null; ids: Set<string> | null }>({ convo: null, ids: null });
  useEffect(() => {
    const seen = seenGifts.current;
    if (seen.convo !== selectedId || !seen.ids) {
      seenGifts.current = { convo: selectedId, ids: new Set(messages.map((m) => m.id)) };
      return;
    }
    for (const m of messages) {
      if (seen.ids.has(m.id)) continue;
      seen.ids.add(m.id);
      if (m.gift) {
        if (m.senderId !== user?.uid) playGift(m.gift, "They", undefined, `dm-${m.id}`);
        continue;
      }
      // Optimistic copies are replaced by the stored message, which plays it once.
      if (m.isDeleted || m.id.startsWith("optimistic-") || m.id.startsWith("pending-")) continue;
      const effect = chatEffectFor(m.text);
      if (effect) {
        playRain(effect.emojis, undefined, `chat-${m.id}`);
        if (m.senderId === user?.uid) void unlockSecret("word-wizard");
      }
    }
  }, [messages, selectedId, user?.uid]);
  // DM Feature Overhaul (Part C/D): per-session cache of every sender's bubble style/color
  // preferences, so the message list can render each sender's OWN look (a group chat naturally
  // ends up with every member's bubbles styled differently) without a per-message profile fetch.
  // "Cached per-session to avoid excessive Firestore reads" per the feature spec — additive-only,
  // same pattern as otherParticipantProfiles above.
  const [senderProfiles, setSenderProfiles] = useState<Map<string, UserProfile>>(new Map());
  // Read by markAllMessagesSeen's effect below without needing either in that effect's own
  // dependency array (which would re-subscribe the whole conversation just because a sender
  // profile finished loading).
  const senderProfilesRef = useRef(senderProfiles);
  senderProfilesRef.current = senderProfiles;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const [text, setText] = useState("");
  // Remember unsent text per thread while the inbox is mounted. Keeping it in
  // memory (rather than persistent localStorage) avoids leaving private chat
  // contents on a shared device after the user closes the tab.
  const conversationDraftsRef = useRef<Map<string, string>>(new Map());
  const draftsLoadedRef = useRef(false);
  /** Unsent text per conversation, as of the last chat switch (for "Draft:" in the list). */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  // Beta feedback bug: "The emoji button doesn't work" — it rendered with no onClick at all,
  // just a "coming soon" tooltip. Same QUICK_EMOJIS-grid pattern FeedCommentSheet's own (already
  // working) emoji button uses.
  const [emojiOpen, setEmojiOpen] = useState(false);
  // "+" on the reaction bar: pick ANY emoji to react with, not just the six quick ones.
  const [reactionPickerFor, setReactionPickerFor] = useState<DMMessage | null>(null);
  // DM Feature Overhaul (Part A): attachment tray + every picker/overlay it can open.
  const [attachmentTrayOpen, setAttachmentTrayOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [gifPickerOpen, setGifPickerOpen] = useState(false);
  const [stickerPickerOpen, setStickerPickerOpen] = useState(false);
  const [sharePickerMode, setSharePickerMode] = useState<"manga" | "post" | null>(null);
  // Media goes preview -> pending bubble ("Sending... 45%") -> real message. `previewFiles` non-null
  // means the preview modal is open; `pendingSends` are the uploads in flight or failed.
  const [previewFiles, setPreviewFiles] = useState<File[] | null>(null);
  const [previewKind, setPreviewKind] = useState<"media" | "file">("media");
  const [pendingSends, setPendingSends] = useState<PendingSend[]>([]);
  const photoVideoInputRef = useRef<HTMLInputElement>(null);
  const anyFileInputRef = useRef<HTMLInputElement>(null);
  // DM Feature Overhaul (Part F): the slide-in DM Settings panel, opened from the header menu.
  const [dmSettingsOpen, setDmSettingsOpen] = useState(false);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const handledWithParam = useRef(false);
  const handledOpenParam = useRef<string | null>(null);
  // Beta feedback: "Context-aware sounds." Tracks the newest message id already seen in the OPEN
  // thread so playIncomingMessageSound only fires for a genuinely new message, never for the
  // initial snapshot when a conversation is first opened/switched.
  const lastSeenMessageIdRef = useRef<string | null>(null);
  const messagesLoadedOnceRef = useRef(false);
  // Beta feedback bug fix: "DM sound playing when opening an old conversation." Belt-and-suspenders
  // alongside messagesLoadedOnceRef/lastSeenMessageIdRef above: this subscription effect depends on
  // `[selectedId, user]`, and `user` (from useAuth) gets a genuinely new object reference on every
  // Firebase token refresh — which tears down and resubscribes this same effect mid-session,
  // resetting the "loaded once" gate. That alone can only ever SUPPRESS a sound, never falsely
  // trigger one, but a message's own createdAt timestamp is a second, independent signal (id/flag
  // state vs. wall-clock time) that costs nothing to also check — a message can only ever play a
  // sound if it's actually newer than the moment this conversation was opened.
  const conversationOpenedAtRef = useRef<number>(0);
  // Beta feedback bug fix: "view-once deletes too fast." Every view-once (or exhausted multi_view)
  // message revealed during THIS visit to the open conversation goes in here (see
  // ViewControlledMedia's onRevealed) rather than expiring the instant it's opened — the cleanup
  // effect below flushes markViewOnceExpired for each of them once the viewer actually leaves.
  const pendingViewOnceRef = useRef<Set<string>>(new Set());
  // uid -> currently-playing, for the sidebar's green dot. Deliberately a plain poll (not a
  // real-time listener) — a conversation list can show many contacts at once, and this only
  // needs to be roughly fresh, not instant.
  const [playingByUid, setPlayingByUid] = useState<Record<string, boolean>>({});
  // uids I've blocked — checked before starting a new conversation and to show the
  // "You've blocked this user" banner on an existing one.
  const [blockedUids, setBlockedUids] = useState<Set<string>>(new Set());
  // Whether the other participant in the currently-open conversation has blocked ME —
  // checked per-conversation (not worth prefetching for every contact in the sidebar).
  const [blockingMe, setBlockingMe] = useState(false);

  // uid -> real-time online status, one subscription per contact currently in the sidebar (see
  // the effect below that opens/closes these as `conversations` changes) — the conversation
  // list's dot and the active thread's "Online"/"Last seen" line both read from this.
  const [statusByUid, setStatusByUid] = useState<Record<string, OnlineStatus>>({});
  const statusUnsubsRef = useRef<Record<string, () => void>>({});
  // Who's currently typing in the OPEN conversation (never includes my own uid).
  const [typingUids, setTypingUids] = useState<string[]>([]);
  const typingClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const amTypingRef = useRef(false);

  // Per-message interactions: which message's context menu is open, which one (if any) is being
  // inline-edited, the draft text for that edit, which reply this thread's draft is attached to,
  // and which message+emoji's reactor list is currently being shown.
  const [menuForId, setMenuForId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [replyingTo, setReplyingTo] = useState<MessageReplyTo | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<DMMessage | null>(null);
  const [reactionViewer, setReactionViewer] = useState<{ emoji: string; uids: string[] } | null>(null);
  const [seenByFor, setSeenByFor] = useState<DMMessage | null>(null);
  // Beta feedback: "Tap the reply quote to scroll to the original message" + in-chat search
  // (below). Both jump to a message by id and flash it briefly — `highlightedMessageId` drives
  // the `.message-highlight` CSS animation (see globals.css) on whichever bubble it names.
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  /** Unread count when this conversation was opened: draws the "N unread messages" divider. */
  const [unreadAnchor, setUnreadAnchor] = useState<{ convo: string; count: number } | null>(null);
  /** Scrolled away from the newest message: shows the jump-to-latest button. */
  const [showJump, setShowJump] = useState(false);
  /** The newest message the viewer has scrolled down to; anything newer counts on the jump button. */
  const [bottomMarker, setBottomMarker] = useState<string | null>(null);
  const nearBottomRef = useRef(true);
  const scrolledForRef = useRef<string | null>(null);
  const lastMessageIdRef = useRef<string | null>(null);
  /** Double tap ❤️: which message shows the heart pop. */
  const [heartBurst, setHeartBurst] = useState<string | null>(null);
  /** Which pinned message the banner shows (cycles on tap). */
  const [pinIndex, setPinIndex] = useState(0);
  const menuOpenedAtRef = useRef(0);
  /** The chat-list row currently swiped open (phones). */
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentResultIndex, setCurrentResultIndex] = useState(0);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = useRef(false);

  // New-message compose modal: search real ÍléOtaku accounts by name/@handle, start (or resume)
  // a conversation with whoever's picked.
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeQuery, setComposeQuery] = useState("");
  const [composeResults, setComposeResults] = useState<UserProfile[]>([]);
  const [composeSearching, setComposeSearching] = useState(false);
  const [composeStartingUid, setComposeStartingUid] = useState<string | null>(null);

  // Compose modal's group-creation sub-flow: toggled on by "Create Group", off by its own back
  // arrow or by the modal closing. Search reuses composeQuery/composeResults above; this layer
  // just adds multi-select + name/photo.
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupMemberUids, setGroupMemberUids] = useState<Set<string>>(new Set());
  const [groupMemberProfiles, setGroupMemberProfiles] = useState<Map<string, UserProfile>>(new Map());
  const [groupName, setGroupName] = useState("");
  const [groupPhotoFile, setGroupPhotoFile] = useState<File | null>(null);
  const [groupPhotoPreview, setGroupPhotoPreview] = useState<string | null>(null);
  const [creatingGroupSubmitting, setCreatingGroupSubmitting] = useState(false);

  // Group info slide-in panel (open group name/photo in the thread header) and its own
  // WhatsApp-style Group Info redesign: this now opens GroupInfoPanel, a dedicated component
  // that owns essentially all of its own member/settings/media state internally.
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [contactInfoOpen, setContactInfoOpen] = useState(false);
  // Beta feedback: "...and also a clear conversation button" — a small menu on the open thread's
  // own header, distinct from the sidebar row's hide/delete-conversation icon.
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [keptPanelOpen, setKeptPanelOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  // 5-tier verification overhaul: the group roster only denormalizes participantNames/Photos
  // (strings) onto the Conversation doc, not verification data — fetched on demand instead of a
  // full schema/write-path change, since a group's member list is small and only loaded while its
  // own info panel is actually open. Still fetched here (rather than inside GroupInfoPanel
  // itself) since MessagesClient already had this exact effect and pattern established.
  const [participantProfiles, setParticipantProfiles] = useState<Map<string, UserProfile>>(new Map());

  // @mention dropdown in the message input — only ever active in a group thread.
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setBlockedUids(new Set());
      return;
    }
    getBlockedUsers(user.uid).then((uids) => setBlockedUids(new Set(uids)));
  }, [user]);

  useEffect(() => {
    if (!authLoading && !user) router.replace("/auth/login");
  }, [authLoading, user, router]);

  // Real-time so an incoming message bubbles that conversation to the top (with its fresh
  // preview/unread badge) without the viewer having to refresh or reselect anything.
  useEffect(() => {
    if (!user) return;
    setLoadingConvos(true);
    const unsub = subscribeToConversations(user.uid, (res) => {
      setConversations(res);
      setLoadingConvos(false);
    });
    return unsub;
  }, [user]);

  // 5-tier verification overhaul: fetches (and caches, additively — never refetches a uid it
  // already has) the badge-relevant fields for every DM's other participant, so the sidebar list
  // can show a verification badge next to each name.
  useEffect(() => {
    if (!user) return;
    const otherUids = Array.from(
      new Set(
        conversations
          .filter((c) => c.type !== "group")
          .map((c) => c.participants.find((id) => id !== user.uid))
          .filter((id): id is string => !!id)
      )
    );
    const missing = otherUids.filter((uid) => !otherParticipantProfiles.has(uid));
    if (missing.length === 0) return;
    let cancelled = false;
    Promise.all(missing.map((uid) => getUserProfile(uid).then((p) => [uid, p] as const))).then((results) => {
      if (cancelled) return;
      setOtherParticipantProfiles((prev) => {
        const next = new Map(prev);
        results.forEach(([uid, p]) => {
          if (p) next.set(uid, p);
        });
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations, user]);

  // Closes the group info panel whenever the open conversation changes, so switching threads
  // never leaves a stale panel open on the new one — GroupInfoPanel resets its own internal
  // sub-flow state (add-members, member-action menu, etc.) on its own `open` prop instead.
  useEffect(() => {
    setGroupInfoOpen(false);
    setGroupMemberUids(new Set());
    setGroupMemberProfiles(new Map());
    setHeaderMenuOpen(false);
  }, [selectedId]);

  // ?open=[conversationId] — from the invite-link join page (app/invite/[code]), right after it
  // adds the visitor as a participant server-side. Just selects it; subscribeToConversations'
  // own live listener is what actually makes the new group show up in the sidebar. Also reacts to a
  // CHANGED value (accepting a group call from the global overlay navigates here even when /messages
  // is already open on a different chat), and accepts ?conversation= as an alias.
  useEffect(() => {
    if (!user) return;
    const openId = searchParams.get("open") ?? searchParams.get("conversation");
    if (!openId || handledOpenParam.current === openId) return;
    handledOpenParam.current = openId;
    setSelectedId(openId);
  }, [user, searchParams]);

  // ?with=[uid] — from a creator page's Message button. Idempotent: startConversation resolves
  // to the same deterministic id whether or not it already exists.
  useEffect(() => {
    if (!user || handledWithParam.current) return;
    const withUid = searchParams.get("with");
    if (!withUid || withUid === user.uid) return;
    handledWithParam.current = true;

    (async () => {
      const [alreadyBlocked, blockedByThem] = await Promise.all([
        getBlockedUsers(user.uid).then((uids) => uids.includes(withUid)),
        isBlockedBy(user.uid, withUid),
      ]);
      if (alreadyBlocked || blockedByThem) {
        toast.error("You can't message this user.");
        return;
      }
      startConversation(user.uid, withUid)
        .then((id) => setSelectedId(id))
        .catch(() => toast.error("Couldn't start that conversation."));
    })();
  }, [user, searchParams]);

  useEffect(() => {
    lastSeenMessageIdRef.current = null;
    messagesLoadedOnceRef.current = false;
    conversationOpenedAtRef.current = Date.now();
    if (!selectedId) {
      setMessages([]);
      return;
    }
    // Beta feedback: unread badges kept climbing for a conversation the viewer was actively
    // looking at, because markDMRead only ever ran once, on open — a message that arrived a
    // second later still bumped unreadCounts (sendDM has no notion of "recipient is already
    // staring at this thread") and nothing zeroed it back out. Re-marking read on every message
    // snapshot, not just on open, keeps the count at 0 for as long as this conversation stays
    // selected.
    const unsub = subscribeToConversation(
      selectedId,
      (msgs) => {
        const newest = msgs[msgs.length - 1];
        const newestIsAfterOpen = !!newest && new Date(newest.createdAt).getTime() >= conversationOpenedAtRef.current;
        if (
          messagesLoadedOnceRef.current &&
          newest &&
          newest.id !== lastSeenMessageIdRef.current &&
          !newest.isSystem &&
          newestIsAfterOpen
        ) {
          // This subscription only ever exists for the conversation currently open on screen, so
          // both the "active thread" and "from conversation" args are always this same
          // `selectedId` — an own message here plays message-out.mp3 (this fires on Firestore's
          // own echo of a send, which happens for every send path — text, media, voice, forward,
          // sticker — with no need to duplicate a sound call at each individual sendDM() call
          // site), and someone else's plays message.mp3.
          playIncomingMessageSound(true, newest.senderId === user?.uid, selectedId, selectedId);
        }
        messagesLoadedOnceRef.current = true;
        lastSeenMessageIdRef.current = newest?.id ?? null;

        setMessages(msgs);
        if (user && document.visibilityState === "visible") markDMRead(selectedId, user.uid).catch(() => {});
        // Beta feedback: "Where's the platinum members read receipts feature?" Auto-marks seen —
        // on open AND on every new message while this conversation stays the one on screen (same
        // snapshot this effect already re-fires markDMRead from) — but only while the tab is
        // actually visible, never for a backgrounded/minimized window.
        if (user && document.visibilityState === "visible") {
          markAllMessagesSeen(
            selectedId,
            user.uid,
            msgs,
            (senderId) => senderProfilesRef.current.get(senderId)?.isPlatinum === true,
            profileRef.current?.dmPreferences?.sendReadReceipts !== false
          ).catch(() => {});
        }
      },
      () => setMessages([])
    );
    if (user && document.visibilityState === "visible") markDMRead(selectedId, user.uid).catch(() => {});
    return unsub;
  }, [selectedId, user]);

  // Beta feedback bug fix: "view-once deletes too fast — before the user even sees it. The correct
  // behavior... deletion happens when the user navigates away." This effect's cleanup is that
  // trigger: it fires right as `selectedId` is about to change (switching to another conversation,
  // deselecting, or leaving the page entirely) — never on the reveal-tap itself — using THIS
  // conversation's own id/uid, captured fresh on every run so the flush always targets the
  // conversation being left, not whichever one is open next.
  useEffect(() => {
    const conversationId = selectedId;
    const uid = user?.uid;
    return () => {
      if (!conversationId || !uid || pendingViewOnceRef.current.size === 0) return;
      const messageIds = Array.from(pendingViewOnceRef.current);
      pendingViewOnceRef.current = new Set();
      messageIds.forEach((messageId) => {
        markViewOnceExpired(conversationId, messageId, uid).catch(() => {});
      });
    };
  }, [selectedId, user]);

  // Beta feedback: "Only mark seen if the conversation is actively visible (not minimized)" —
  // covers the flip side too: coming BACK to a backgrounded tab with this same conversation still
  // open re-marks whatever arrived while it was hidden, instead of waiting on the next message.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState !== "visible" || !user || !selectedId) return;
      markDMRead(selectedId, user.uid).catch(() => {});
      markAllMessagesSeen(
        selectedId,
        user.uid,
        messages,
        (senderId) => senderProfilesRef.current.get(senderId)?.isPlatinum === true,
        profileRef.current?.dmPreferences?.sendReadReceipts !== false
      ).catch(() => {});
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, user, messages]);

  // DM Feature Overhaul (Part C/D): fetches (additively) every message sender's profile, for
  // their bubbleStyle/bubbleColor — see senderProfiles' own doc comment above.
  useEffect(() => {
    const missing = Array.from(new Set(messages.map((m) => m.senderId))).filter(
      (uid) => !senderProfiles.has(uid)
    );
    if (missing.length === 0) return;
    let cancelled = false;
    Promise.all(missing.map((uid) => getUserProfile(uid).then((p) => [uid, p] as const))).then((results) => {
      if (cancelled) return;
      setSenderProfiles((prev) => {
        const next = new Map(prev);
        results.forEach(([uid, p]) => {
          if (p) next.set(uid, p);
        });
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  useEffect(() => {
    setBlockingMe(false);
    setOtherProfile(null);
    if (!user || !selectedId) return;
    const convo = conversations.find((c) => c.id === selectedId);
    const other = convo?.participants.find((id) => id !== user.uid);
    if (!other) return;
    isBlockedBy(user.uid, other).then(setBlockingMe);
    getUserProfile(other).then(setOtherProfile).catch(() => setOtherProfile(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, user, conversations.length]);

  // Real-time typing indicator for whichever conversation is open — torn down and re-subscribed
  // whenever the selected conversation changes, and cleared (both locally and via setTyping)
  // when leaving one so a stale "typing..." can never linger in a conversation you've left.
  useEffect(() => {
    setTypingUids([]);
    if (!selectedId) return;
    const unsub = subscribeToTyping(selectedId, (uids) =>
      setTypingUids(user ? uids.filter((uid) => uid !== user.uid) : uids)
    );
    return () => {
      unsub();
      if (amTypingRef.current && user) {
        setTyping(selectedId, user.uid, false);
        amTypingRef.current = false;
      }
      if (typingClearTimerRef.current) clearTimeout(typingClearTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // One real-time online-status subscription per contact currently in the sidebar, opened and
  // closed as `conversations` changes rather than a fixed poll — presence is cheap to listen to
  // (a single small doc per uid) and this list is rarely more than a handful of people.
  useEffect(() => {
    if (!user) return;
    const otherUids = new Set(
      conversations.map((c) => c.participants.find((id) => id !== user.uid)).filter((id): id is string => !!id)
    );
    const subs = statusUnsubsRef.current;
    for (const uid of Array.from(otherUids)) {
      if (subs[uid]) continue;
      subs[uid] = subscribeToUserStatus(uid, (status) => {
        setStatusByUid((prev) => ({ ...prev, [uid]: status }));
      });
    }
    for (const uid of Object.keys(subs)) {
      if (otherUids.has(uid)) continue;
      subs[uid]();
      delete subs[uid];
      setStatusByUid((prev) => {
        if (!(uid in prev)) return prev;
        const next = { ...prev };
        delete next[uid];
        return next;
      });
    }
  }, [conversations, user]);

  // Unsubscribes every open online-status listener on unmount (the effect above only closes
  // ones for contacts that dropped OUT of the list, not the whole set when the page itself
  // unmounts).
  useEffect(() => {
    return () => {
      Object.values(statusUnsubsRef.current).forEach((unsub) => unsub());
      statusUnsubsRef.current = {};
    };
  }, []);

  useEffect(() => {
    // Set scrollTop directly on the message pane itself rather than bottomRef.scrollIntoView() —
    // confirmed live that scrollIntoView() was walking past this container to the outer PAGE's
    // own scroll position (since the 600px box isn't always fully within the viewport when a
    // thread opens), landing well past the input and into the site footer instead of just
    // snapping the message list to its latest message. Setting scrollTop only ever touches this
    // one element, so it can't leak into page scroll no matter where the box sits on screen.
    //
    // Opening a conversation lands on the "unread messages" divider if there is one, else the
    // newest message. After that, new messages only pull the view down if you were already at the
    // bottom (or sent them yourself); reading older messages is never interrupted, and the
    // jump-to-latest button counts what arrived instead.
    const el = messagesContainerRef.current;
    if (!el) return;
    const last = messages[messages.length - 1];
    const isNew = !!last && last.id !== lastMessageIdRef.current;
    if (scrolledForRef.current !== selectedId && messages.length > 0) {
      scrolledForRef.current = selectedId;
      const divider = el.querySelector<HTMLElement>("[data-unread-divider]");
      if (divider) el.scrollTop += divider.getBoundingClientRect().top - el.getBoundingClientRect().top - 16;
      else el.scrollTop = el.scrollHeight;
    } else if (nearBottomRef.current || (isNew && last.senderId === user?.uid)) {
      el.scrollTop = el.scrollHeight;
    }
    lastMessageIdRef.current = last?.id ?? null;
  }, [messages, pendingSends.length, selectedId, user?.uid]);

  // Images and link previews load after the text: stay pinned to the bottom while they do.
  useEffect(() => {
    const el = messagesContainerRef.current;
    const content = el?.querySelector("[data-thread-content]");
    if (!el || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (nearBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [selectedId]);

  // Leaving a conversation stops its voice note.
  useEffect(() => () => stopVoice(), [selectedId]);

  // A deep link from Shared Media can target any historical message; the existing
  // live conversation subscription loads the whole thread. Don't allow the ordinary
  // "scroll to newest" effect to win after we have found and highlighted the target.
  useEffect(() => {
    const messageId = searchParams.get("message");
    const requestedConversation = searchParams.get("open") ?? searchParams.get("conversation");
    if (!messageId || !requestedConversation || selectedId !== requestedConversation ||
        highlightedFromLinkRef.current === requestedConversation + ":" + messageId ||
        !messages.some(m => m.id === messageId)) return;
    const key = requestedConversation + ":" + messageId;
    const frame = requestAnimationFrame(() => {
      const element = document.getElementById(`message-${messageId}`);
      if (!element) return;
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMessageId(messageId);
      highlightedFromLinkRef.current = key;
      setTimeout(() => setHighlightedMessageId(v => v === messageId ? null : v), 3000);
    });
    return () => cancelAnimationFrame(frame);
  }, [messages, searchParams, selectedId]);

  // Sidebar Spotify dots: poll every 60s rather than subscribing per-contact in real time —
  // this list can hold many conversations at once, and "roughly current" is enough for a dot.
  useEffect(() => {
    if (!user || conversations.length === 0) return;
    const otherUids = Array.from(
      new Set(conversations.map((c) => c.participants.find((id) => id !== user.uid)).filter((id): id is string => !!id))
    );

    let cancelled = false;
    async function poll() {
      const entries = await Promise.all(
        otherUids.map(async (uid) => [uid, (await getNowPlayingOnce(uid))?.isPlaying === true] as const)
      );
      if (!cancelled) setPlayingByUid(Object.fromEntries(entries));
    }
    poll();
    const interval = setInterval(poll, 60_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations, user]);

  // Compose modal search — small debounce so we're not re-querying on every keystroke.
  // GroupInfoPanel (the group info redesign) now runs its own independent add-members search
  // rather than sharing this state.
  useEffect(() => {
    if (!composeOpen) return;
    const term = composeQuery.trim();
    if (!term) {
      setComposeResults([]);
      setComposeSearching(false);
      return;
    }
    setComposeSearching(true);
    const timer = setTimeout(() => {
      searchUsers(term)
        .then((res) => setComposeResults(res.filter((u) => u.uid !== user?.uid)))
        .catch(() => setComposeResults([]))
        .finally(() => setComposeSearching(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [composeQuery, composeOpen, user]);

  // PART 5 — voice calls: initiates a call from the open thread's own phone icon (1:1 only).
  async function handleStartCall(targetUid: string, targetName: string, targetPhoto: string | undefined, kind: CallKind = "voice") {
    if (!user) return;
    // Inside the tap, before any await: iOS only starts audio processing from a gesture.
    primeVoiceEngine();
    if (useActiveCall.getState().callId) {
      toast.error("You're already on a call.");
      return;
    }
    // Beta feedback: "...and you can't call till that person replies" — same first-reply gate as
    // sendDM, applied to calling too.
    if (selectedId && (await isAwaitingFirstReply(selectedId, user.uid, targetUid))) {
      toast.error("Wait for them to reply before calling.");
      return;
    }
    // Beta feedback bug: "we can't hear each other on calls" — checked up front so a mic the
    // browser already knows is blocked never gets as far as showing a ringing/calling screen.
    if ((await checkMicrophonePermission()) === "denied") {
      toast.error("Please enable microphone access in your browser settings to make a call.");
      return;
    }
    if (kind === "video" && (await checkCameraPermission()) === "denied") {
      toast("Camera access is blocked, so this will be a voice call.");
      kind = "voice";
    }
    const callId = newCallId();
    const call = new WebRTCCall(callId);
    if (selectedId) call.setChatContext(selectedId, profile?.displayName ?? "Someone");
    // Push notifications only reach people who've enabled them (most accounts haven't) — say so up
    // front instead of letting the caller wonder why the other side never noticed the call.
    getUserProfile(targetUid)
      .then((p) => {
        if (p && (p.fcmTokens ?? []).length === 0) {
          toast(`${targetName} hasn't turned on notifications, so they may not notice this call until they open ÍléOtaku.`, { duration: 6000 });
        }
      })
      .catch(() => {});
    useActiveCall.getState().start(callId, call, { uid: targetUid, displayName: targetName, photoURL: targetPhoto }, "outgoing", "ringing", kind);
    try {
      await call.startCall(user.uid, targetUid, kind);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't start the call — check your microphone permissions.");
      useActiveCall.getState().reset();
    }
  }

  async function handleStartConversation(targetUid: string) {
    if (!user || targetUid === user.uid) return;
    setComposeStartingUid(targetUid);
    try {
      const [alreadyBlocked, blockedByThem] = await Promise.all([
        getBlockedUsers(user.uid).then((uids) => uids.includes(targetUid)),
        isBlockedBy(user.uid, targetUid),
      ]);
      if (alreadyBlocked || blockedByThem) {
        toast.error("You can't message this user.");
        return;
      }
      const id = await startConversation(user.uid, targetUid);
      setSelectedId(id);
      setComposeOpen(false);
      setComposeQuery("");
      setComposeResults([]);
    } catch {
      toast.error("Couldn't start that conversation.");
    } finally {
      setComposeStartingUid(null);
    }
  }

  function closeComposeModal() {
    setComposeOpen(false);
    setComposeQuery("");
    setComposeResults([]);
    setCreatingGroup(false);
    setGroupMemberUids(new Set());
    setGroupMemberProfiles(new Map());
    setGroupName("");
    setGroupPhotoFile(null);
    setGroupPhotoPreview(null);
  }

  function toggleGroupMember(u: UserProfile) {
    setGroupMemberUids((prev) => {
      const next = new Set(prev);
      if (next.has(u.uid)) next.delete(u.uid);
      else next.add(u.uid);
      return next;
    });
    setGroupMemberProfiles((prev) => {
      const next = new Map(prev);
      if (next.has(u.uid)) next.delete(u.uid);
      else next.set(u.uid, u);
      return next;
    });
  }

  function handleGroupPhotoSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setGroupPhotoFile(file);
    setGroupPhotoPreview(URL.createObjectURL(file));
  }

  async function handleCreateGroup() {
    if (!user || !groupName.trim() || groupMemberUids.size === 0) return;
    setCreatingGroupSubmitting(true);
    try {
      let photoURL: string | undefined;
      if (groupPhotoFile) {
        const uploaded = await uploadImage(groupPhotoFile, `group-photos/${user.uid}`);
        photoURL = uploaded.secureUrl;
      }
      const id = await createGroup(user.uid, groupName, photoURL, Array.from(groupMemberUids));
      setSelectedId(id);
      closeComposeModal();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't create the group.");
    } finally {
      setCreatingGroupSubmitting(false);
    }
  }

  const selectedGroup = conversations.find((c) => c.id === selectedId && c.type === "group");
  const isGroupAdmin = selectedGroup && user ? (selectedGroup.adminUids ?? []).includes(user.uid) : false;
  // Pinned messages: anyone in a 1:1, admins in a group. Only pins whose message is still around.
  const pinConvo = conversations.find((c) => c.id === selectedId);
  const canPin = !!pinConvo && (pinConvo.type !== "group" || isGroupAdmin);
  const pinnedList = (pinConvo?.pinnedMessages ?? []).filter((p) => messages.some((x) => x.id === p.messageId && !x.isDeleted));
  const pinnedIds = new Set(pinnedList.map((p) => p.messageId));

  async function handleTogglePinChat(c: Conversation) {
    if (!user) return;
    const pinned = !!c.pinnedBy?.[user.uid];
    if (!pinned && conversations.filter((x) => x.pinnedBy?.[user.uid]).length >= MAX_PINNED_CHATS) {
      toast(`You can pin up to ${MAX_PINNED_CHATS} chats.`);
      return;
    }
    try {
      await setChatPinned(c.id, user.uid, !pinned);
    } catch {
      toast.error("Couldn't pin this chat.");
    }
  }

  async function handleTogglePin(m: DMMessage) {
    closeMenu();
    if (!selectedId || !user) return;
    try {
      if (pinnedIds.has(m.id)) {
        await unpinMessage(selectedId, m.id);
        toast("Unpinned");
      } else {
        await pinMessage(selectedId, {
          messageId: m.id,
          preview: truncate(m.text, 120) || mediaReplyPreview(m),
          senderName: m.senderId === user.uid ? (profile?.displayName ?? "You") : senderNameOf(m),
          pinnedBy: user.uid,
        });
        setPinIndex(0);
        toast("Pinned for everyone in this chat");
      }
    } catch {
      toast.error("Couldn't change the pin.");
    }
  }
  const groupParticipantsKey = selectedGroup?.participants.join(",") ?? "";

  // Group voice calls: a live (ringing/active, heartbeat still fresh) call in the open group drives
  // the "Group call in progress — Join" banner and turns the phone icon into a Join button.
  const [liveGroupCalls, setLiveGroupCalls] = useState<GroupCall[]>([]);
  const [callPickerOpen, setCallPickerOpen] = useState(false);
  const [callPicked, setCallPicked] = useState<Set<string>>(new Set());
  const [callBusy, setCallBusy] = useState(false);
  const [callClock, setCallClock] = useState(() => Date.now());
  const groupCallPhase = useGroupCall((s) => s.phase);
  const myGroupCallId = useGroupCall((s) => s.callId);
  const selectedGroupId = selectedGroup?.id ?? null;
  useEffect(() => {
    if (!user || !selectedGroupId) {
      setLiveGroupCalls([]);
      return;
    }
    return subscribeToLiveGroupCalls(user.uid, selectedGroupId, setLiveGroupCalls);
  }, [user, selectedGroupId]);
  useEffect(() => {
    if (!selectedGroupId) return;
    const t = setInterval(() => setCallClock(Date.now()), 5000);
    return () => clearInterval(t);
  }, [selectedGroupId]);
  const liveGroupCall = liveGroupCalls.find((c) => isGroupCallLive(c, callClock)) ?? null;

  const groupCallUser: CallUser | null = user
    ? {
        uid: user.uid,
        displayName: profile?.displayName || user.displayName || "Member",
        photoURL: profile?.photoURL || user.photoURL || undefined,
      }
    : null;

  async function runGroupCall(action: () => Promise<void>) {
    setCallBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't start the call.");
    } finally {
      setCallBusy(false);
    }
  }

  /** The phone icon in a group's header: joins the call already running here, or starts one. */
  function handleGroupCallButton() {
    if (!selectedGroup || !groupCallUser || callBusy) return;
    if (groupCallPhase !== "idle") {
      // Already on THIS call (it's just minimized): bring it back instead of complaining.
      if (liveGroupCall && myGroupCallId === liveGroupCall.callId) useGroupCall.getState().setMinimized(false);
      else toast.error("You're already on a group call.");
      return;
    }
    if (liveGroupCall) {
      runGroupCall(() => useGroupCall.getState().join(liveGroupCall.callId, groupCallUser));
      return;
    }
    const others = selectedGroup.participants.filter((uid) => uid !== groupCallUser.uid);
    if (others.length + 1 > GROUP_CALL_MAX) {
      // Mesh calls top out at six people, so in a bigger group the caller picks who to ring.
      setCallPicked(new Set());
      setCallPickerOpen(true);
      return;
    }
    runGroupCall(() => useGroupCall.getState().start(selectedGroup, groupCallUser));
  }

  // 5-tier verification overhaul: fetches full profiles for the group roster's badges — see
  // participantProfiles' own doc comment above for why this is on-demand rather than denormalized.
  useEffect(() => {
    if (!groupInfoOpen || !groupParticipantsKey) {
      setParticipantProfiles(new Map());
      return;
    }
    let cancelled = false;
    Promise.all(groupParticipantsKey.split(",").map((uid) => getUserProfile(uid))).then((profiles) => {
      if (cancelled) return;
      const map = new Map<string, UserProfile>();
      profiles.forEach((p, i) => {
        if (p) map.set(groupParticipantsKey.split(",")[i], p);
      });
      setParticipantProfiles(map);
    });
    return () => {
      cancelled = true;
    };
  }, [groupInfoOpen, groupParticipantsKey]);

  // Beta feedback: "Allow us to delete people we no longer chat [with]" — hides the conversation
  // from this user's own sidebar only (see hideConversationForUser's doc comment); the other
  // participant's view and every message are untouched, and it reappears the next time anyone
  // sends a new message into it.
  async function handleHideConversation(conversationId: string) {
    if (!user) return;
    try {
      await hideConversationForUser(conversationId, user.uid);
      if (selectedId === conversationId) setSelectedId(null);
    } catch {
      toast.error("Couldn't remove this conversation.");
    }
  }

  // Beta feedback: "...and also a clear conversation button." Empties the thread's history for
  // this user only — see clearConversationForUser's own doc comment for how it differs from
  // hideConversationForUser above.
  async function handleClearConversation() {
    if (!user || !selectedId) return;
    setClearing(true);
    try {
      await clearConversationForUser(selectedId, user.uid);
      setHeaderMenuOpen(false);
      toast.success("Conversation cleared.");
    } catch {
      toast.error("Couldn't clear this conversation.");
    } finally {
      setClearing(false);
    }
  }

  async function handleSend() {
    if (!user || !selectedId || !text.trim()) return;
    if (blockedFromSending()) return;
    setSending(true);
    const value = text;
    const replyTo = replyingTo ?? undefined;
    conversationDraftsRef.current.delete(selectedId);
    setText("");
    setReplyingTo(null);
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    // Sending counts as "done typing" — clear immediately rather than waiting out the debounce.
    if (typingClearTimerRef.current) clearTimeout(typingClearTimerRef.current);
    if (amTypingRef.current) {
      amTypingRef.current = false;
      setTyping(selectedId, user.uid, false);
    }
    // Optimistic: show the message immediately, before Firestore's real-time listener confirms
    // it — subscribeToConversation will replace this with the server-confirmed list the moment
    // it comes back, but the sender shouldn't have to wait a round-trip to see their own message.
    const optimistic: DMMessage = {
      id: `optimistic-${Date.now()}`,
      conversationId: selectedId,
      senderId: user.uid,
      text: value,
      createdAt: new Date().toISOString(),
      ...(replyTo ? { replyTo } : {}),
    };
    setMessages((prev) => [...prev, optimistic]);
    try {
      await sendDM(selectedId, user.uid, value, { replyTo });
      // getConversations refetch isn't needed for the sidebar (subscribeToConversations already
      // picks up the updated lastMessage/lastMessageAt in real time); kept as a no-op-safe
      // read only if that ever needs a manual nudge.
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't send your message.");
      conversationDraftsRef.current.set(selectedId, value);
      setText(value);
      setReplyingTo(replyTo ?? null);
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  // DM Feature Overhaul (Part A): shared guard + send path for every non-text attachment type —
  // handleSend above stays text-only (it's also the Enter-key path, which media messages never
  // go through) rather than growing branches for each media kind.
  function blockedFromSending(): boolean {
    if (!user || !selectedId) return true;
    if (isSuspended(profile)) {
      toast.error(suspensionMessage(profile));
      return true;
    }
    const other = conversations.find((c) => c.id === selectedId)?.participants.find((id) => id !== user.uid);
    if ((other && blockedUids.has(other)) || blockingMe) {
      toast.error("You can't message this user.");
      return true;
    }
    return false;
  }

  async function sendMediaMessage(options: SendDMOptions) {
    if (!user || !selectedId || blockedFromSending()) return;
    try {
      await sendDM(selectedId, user.uid, "", options);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't send that.");
    }
  }

  /* ---------------- photos, videos, files, voice notes ----------------
   * Beta feedback: "Once I record an audio or select a file, it shouldn't just send like that... It
   * should show on my end like Telegram's, with the option to add a caption." Everything now goes
   * through a preview first (MediaPreviewModal for photos/videos/files, the inline preview bar for
   * voice notes); only "Send" starts an upload, and the upload shows up in the thread immediately as
   * a "Sending... 45%" bubble that turns into the real message (or a Retry/Delete bubble on failure). */

  function patchPending(id: string, patch: Partial<PendingSend>) {
    setPendingSends((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }

  function removePending(id: string) {
    setPendingSends((prev) => {
      const gone = prev.find((p) => p.id === id);
      if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }

  /** Runs `exec` (upload, then send) behind a pending bubble. Captures the conversation it was started
   * in, so switching threads mid-upload still delivers to the right one. */
  function enqueueSend(
    spec: Pick<PendingSend, "kind" | "previewUrl" | "fileName" | "duration" | "waveform" | "count"> & {
      exec: (onProgress: (percent: number) => void) => Promise<void>;
    }
  ) {
    if (!selectedId) return;
    const id = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const { exec, ...display } = spec;
    const run = async () => {
      patchPending(id, { status: "uploading", percent: 0 });
      try {
        await exec((percent) => patchPending(id, { percent }));
        removePending(id);
      } catch (error) {
        console.error("[dm] media send failed:", error);
        patchPending(id, { status: "failed" });
      }
    };
    setPendingSends((prev) => [
      ...prev,
      { ...display, id, conversationId: selectedId, status: "uploading", percent: 0, retry: run, discard: () => removePending(id) },
    ]);
    void run();
  }

  /** Shared by the photo/video file input and drag-and-drop (see handleComposerDrop below) — both
   * just need to hand this a raw file list. */
  function stageMediaFiles(picked: File[]) {
    if (picked.length === 0 || !user || !selectedId || blockedFromSending()) return;
    const usable = picked.filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/"));
    if (usable.length === 0) {
      const heic = picked.some((f) => f.type === "image/heic" || f.type === "image/heif");
      toast.error(heic ? "HEIC photos aren't supported yet — try converting to JPEG first." : "That file type isn't supported — pick a photo or video.");
      return;
    }
    if (usable.length < picked.length) toast(`${picked.length - usable.length} unsupported file(s) were skipped.`);
    void stageWithinVideoLimits(usable);
  }

  /** Videos are measured before anything uploads; any over the DM limit are dropped with a reason. */
  async function stageWithinVideoLimits(files: File[]) {
    const tier = videoTier(profile);
    const kept: File[] = [];
    for (const file of files) {
      if (!file.type.startsWith("video/")) { kept.push(file); continue; }
      try {
        await assertVideoWithinLimit("dm", tier, file);
        kept.push(file);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "That video is too long to send.");
      }
    }
    if (kept.length === 0) return;
    setPreviewKind("media");
    setPreviewFiles(kept);
  }

  function handlePhotoVideoPicked(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    stageMediaFiles(picked);
  }

  // Beta feedback: "Allow drag and drop into dms."
  function handleComposerDragOver(e: React.DragEvent) {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    setComposerDragActive(true);
  }
  function handleComposerDragLeave(e: React.DragEvent) {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setComposerDragActive(false);
  }
  function handleComposerDrop(e: React.DragEvent) {
    e.preventDefault();
    setComposerDragActive(false);
    stageMediaFiles(Array.from(e.dataTransfer.files ?? []));
  }

  function handleAnyFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !user || !selectedId || blockedFromSending()) return;
    if (file.size > 25 * 1024 * 1024) {
      toast.error("Files must be under 25MB.");
      return;
    }
    setPreviewKind("file");
    setPreviewFiles([file]);
  }

  function handleCameraCapture(file: File) {
    if (!user || !selectedId || blockedFromSending()) return;
    void stageWithinVideoLimits([file]);
  }

  /** "Send" in the preview modal: the first message carries the caption; photos go together as one
   * message (a grid), each video and the file go as their own. */
  function handlePreviewSend(result: MediaPreviewResult) {
    const files = previewFiles;
    const kind = previewKind;
    setPreviewFiles(null);
    if (!files || !user || !selectedId || blockedFromSending()) return;
    const convo = selectedId;
    const uid = user.uid;
    const folder = `dms/${convo}`;
    let caption: string | undefined = result.caption || undefined;
    const takeCaption = () => {
      const c = caption ?? "";
      caption = undefined;
      return c;
    };

    const viewSettings = result.viewSettings;

    if (kind === "file") {
      const file = files[0];
      const text = takeCaption();
      enqueueSend({
        kind: "file",
        fileName: file.name,
        exec: async (onProgress) => {
          const { secureUrl } = await uploadAnyFile(file, folder, onProgress);
          if (!secureUrl) throw new Error("Upload returned no URL.");
          await sendDM(convo, uid, text, { mediaType: "file", mediaUrl: secureUrl, mediaFileName: file.name, mediaSize: file.size, viewSettings });
        },
      });
      return;
    }

    const images = result.items.filter((i) => i.kind === "image");
    const videos = result.items.filter((i) => i.kind === "video");

    if (images.length > 0) {
      const text = takeCaption();
      enqueueSend({
        kind: "image",
        count: images.length,
        previewUrl: URL.createObjectURL(images[0].file),
        exec: async (onProgress) => {
          if (viewSettings?.mode === "view_once") {
            // Fail closed: never store a public image URL for a new view-once DM.
            const privateMedia = [];
            for (let i = 0; i < images.length; i++) {
              privateMedia.push(await uploadPrivateDM(images[i].file, convo, "image", p => onProgress(((i + p / 100) / images.length) * 100)));
            }
            await sendDM(convo, uid, text, {
              mediaType: "image", privateMedia, viewSettings,
              ...(images.length === 1 ? { mediaWidth: images[0].width, mediaHeight: images[0].height } : {}),
            });
          } else {
            const urls: string[] = [];
            for (let i = 0; i < images.length; i++) {
              const { secureUrl } = await uploadImageWithProgress(images[i].file, folder, p => onProgress(((i + p / 100) / images.length) * 100));
              if (!secureUrl) throw new Error("Upload returned no URL.");
              urls.push(secureUrl);
            }
            await sendDM(convo, uid, text, {
              mediaType: "image", mediaUrl: urls[0],
              ...(urls.length > 1 ? { mediaUrls: urls } : { mediaWidth: images[0].width, mediaHeight: images[0].height }),
              viewSettings,
            });
          }
        },
      });
    }

    for (const video of videos) {
      const text = takeCaption();
      enqueueSend({
        kind: "video",
        previewUrl: URL.createObjectURL(video.file),
        exec: async (onProgress) => {
          if (viewSettings?.mode === "view_once") {
            const protectedVideo = await uploadPrivateDM(video.file, convo, "video", onProgress);
            await sendDM(convo, uid, text, {
              mediaType: "video", privateMedia: [protectedVideo], viewSettings,
              mediaDuration: video.duration, mediaWidth: video.width, mediaHeight: video.height,
            });
          } else {
            const { secureUrl } = await uploadVideo(video.file, folder, onProgress);
            if (!secureUrl) throw new Error("Upload returned no URL.");
            await sendDM(convo, uid, text, {
              mediaType: "video", mediaUrl: secureUrl, mediaDuration: video.duration,
              mediaWidth: video.width, mediaHeight: video.height, viewSettings,
            });
          }
        },
      });
    }
  }

  /** The voice preview's Send button: the recording is already finished and sitting in memory; this is
   * the first moment anything touches the network. */
  function handleVoiceDraftSend(draft: VoiceDraft, viewSettings?: ViewSettingsChoice) {
    if (!user || !selectedId || blockedFromSending()) {
      URL.revokeObjectURL(draft.url);
      return;
    }
    const convo = selectedId;
    const uid = user.uid;
    enqueueSend({
      kind: "voice",
      duration: draft.seconds,
      waveform: draft.waveform,
      previewUrl: draft.url,
      exec: async (onProgress) => {
        const { secureUrl } = await uploadVoiceNote(draft.blob, `dms/${convo}/voice`, onProgress);
        if (!secureUrl) throw new Error("Upload returned no URL.");
        await sendDM(convo, uid, "", {
          mediaType: "voice",
          mediaUrl: secureUrl,
          mediaDuration: draft.seconds,
          ...(draft.waveform.length > 0 ? { mediaWaveform: draft.waveform } : {}),
          viewSettings,
        });
      },
    });
  }

  const voice = useVoiceNote({
    maxSeconds: obaActiveNow(profile) ? MEMBERSHIP_LIMITS.oba.voiceSeconds : profile?.isPlatinum ? VOICE_MAX_SECONDS_PLATINUM : VOICE_MAX_SECONDS_FREE,
    onSend: handleVoiceDraftSend,
  });

  function handleGifSelected(gif: TenorGif) {
    sendMediaMessage({ mediaType: "gif", mediaUrl: gif.fullUrl, mediaWidth: gif.width, mediaHeight: gif.height });
  }

  function handleStickerSelected(sticker: string) {
    sendMediaMessage({ mediaType: "sticker", mediaUrl: sticker });
  }

  function handleShareSelected(item: SharedManga | SharedPost) {
    setSharePickerMode(null);
    if (item.kind === "manga") {
      sendMediaMessage({ sharedMangaId: item.id, sharedMangaTitle: item.title, sharedMangaCoverURL: item.coverURL });
    } else {
      sendMediaMessage({
        sharedPostId: item.id,
        sharedPostAuthorName: item.authorName,
        sharedPostPreviewText: item.previewText,
        ...(item.mediaUrl ? { sharedPostMediaUrl: item.mediaUrl } : {}),
      });
    }
  }

  function handleTextareaInput(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const value = e.target.value;
    setText(value);
    if (selectedId) {
      if (value) conversationDraftsRef.current.set(selectedId, value);
      else conversationDraftsRef.current.delete(selectedId);
    }
    const el = e.target;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;

    // @mention dropdown, group threads only — active while the text up to the caret ends in an
    // "@" followed by zero or more non-space characters with no space since that "@".
    if (selectedGroup) {
      const upToCaret = value.slice(0, el.selectionStart ?? value.length);
      const atMatch = /(?:^|\s)@(\w*)$/.exec(upToCaret);
      setMentionQuery(atMatch ? atMatch[1] : null);
    } else {
      setMentionQuery(null);
    }

    if (!user || !selectedId) return;
    if (!amTypingRef.current) {
      amTypingRef.current = true;
      setTyping(selectedId, user.uid, true);
    }
    if (typingClearTimerRef.current) clearTimeout(typingClearTimerRef.current);
    typingClearTimerRef.current = setTimeout(() => {
      amTypingRef.current = false;
      setTyping(selectedId, user.uid, false);
    }, TYPING_CLEAR_DELAY_MS);
  }

  function insertMention(displayName: string) {
    if (!textareaRef.current) return;
    const token = displayName.replace(/\s+/g, "");
    const el = textareaRef.current;
    const caret = el.selectionStart ?? text.length;
    const upToCaret = text.slice(0, caret);
    const replaced = upToCaret.replace(/(?:^|\s)@(\w*)$/, (m) => `${m[0] === "@" ? "" : " "}@${token} `);
    const newText = replaced + text.slice(caret);
    setText(newText);
    if (selectedId) conversationDraftsRef.current.set(selectedId, newText);
    setMentionQuery(null);
    // Refocus so the user can keep typing right after the inserted mention.
    requestAnimationFrame(() => {
      el.focus();
      const pos = replaced.length;
      el.setSelectionRange(pos, pos);
    });
  }

  function openMenu(messageId: string) {
    menuOpenedAtRef.current = Date.now();
    setMenuForId(messageId);
  }
  /** Taps in the first moments after the menu opens are the long press ending, not a choice. */
  function guardMenuClick(e: React.MouseEvent) {
    if (Date.now() - menuOpenedAtRef.current < 350) {
      e.stopPropagation();
      e.preventDefault();
    }
  }
  function closeMenu() {
    setMenuForId(null);
  }

  // Long-press (mobile) opens the same context menu a right-click does on desktop. The "fired"
  // flag suppresses the click that a touchend otherwise also produces, so a long-press doesn't
  // also register as a tap-to-nothing right after the menu opens.
  function handleTouchStart(messageId: string) {
    longPressFiredRef.current = false;
    longPressTimerRef.current = setTimeout(() => {
      longPressFiredRef.current = true;
      navigator.vibrate?.(12);
      openMenu(messageId);
    }, LONG_PRESS_MS);
  }
  function handleTouchEnd() {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
  }
  function handleContextMenu(e: React.MouseEvent, messageId: string) {
    e.preventDefault();
    openMenu(messageId);
  }

  function startEdit(m: DMMessage) {
    setEditingId(m.id);
    setEditDraft(m.text);
    closeMenu();
  }
  async function saveEdit(messageId: string) {
    if (!selectedId || !editDraft.trim()) return;
    try {
      await editMessage(selectedId, messageId, editDraft);
      setEditingId(null);
    } catch {
      toast.error("Couldn't save your edit.");
    }
  }

  async function handleDelete(messageId: string, forEveryone: boolean) {
    if (!selectedId || !user) return;
    closeMenu();
    try {
      await deleteMessage(selectedId, messageId, user.uid, forEveryone);
    } catch {
      toast.error("Couldn't delete that message.");
    }
  }

  async function handleReact(m: DMMessage, emoji: string) {
    if (!selectedId || !user) return;
    closeMenu();
    const alreadyReacted = m.reactions?.find((r) => r.emoji === emoji)?.uids.includes(user.uid);
    try {
      if (alreadyReacted) {
        await removeReaction(selectedId, m.id, user.uid, emoji);
      } else {
        await addReaction(selectedId, m.id, user.uid, emoji);
      }
    } catch {
      toast.error("Couldn't add your reaction.");
    }
  }

  function handleReply(m: DMMessage) {
    if (!user) return;
    setReplyingTo({
      messageId: m.id,
      senderName: senderNameOf(m),
      preview: truncate(m.text, 80) || mediaReplyPreview(m),
    });
    closeMenu();
    textareaRef.current?.focus();
  }

  /** "Keep Message": exempts one message from the disappearing timer (only offered in chats with disappearing
   * messages on). If someone else already kept it, this adds you to the keepers rather than toggling it off. */
  async function handleToggleKeep(m: DMMessage) {
    closeMenu();
    if (!user || !selectedId) return;
    const keptByMe = m.keptBy?.includes(user.uid) ?? false;
    try {
      if (keptByMe) await unkeepMessage(selectedId, m.id, user.uid);
      else await keepMessage(selectedId, m.id, user.uid);
      toast.success(keptByMe ? "Unkept." : "Kept — it won't disappear.");
    } catch {
      toast.error("Couldn't update that message.");
    }
  }

  /** DM downloads are ALWAYS the plain original — no watermark, ever: private conversations stay private. */
  async function handleDownloadMessage(m: DMMessage) {
    closeMenu();
    const urls = m.mediaUrls && m.mediaUrls.length > 0 ? m.mediaUrls : m.mediaUrl ? [m.mediaUrl] : [];
    const ext = m.mediaType === "video" ? "mp4" : m.mediaType === "voice" ? "webm" : "jpg";
    for (let i = 0; i < urls.length; i++) {
      const name = m.mediaType === "file" && m.mediaFileName ? m.mediaFileName : `${m.mediaType ?? "media"}-${m.id.slice(0, 6)}${urls.length > 1 ? `-${i + 1}` : ""}.${ext}`;
      await downloadMediaDirect(urls[i], name);
    }
  }

  async function handleCopy(m: DMMessage) {
    closeMenu();
    try {
      await navigator.clipboard.writeText(m.text);
      toast.success("Copied.");
    } catch {
      toast.error("Couldn't copy that.");
    }
  }

  // PART 6 — sticker packs: "Long press on received sticker → 'Save Sticker' option."
  async function handleSaveSticker(stickerUrl: string) {
    closeMenu();
    if (!user) return;
    await saveSticker(user.uid, stickerUrl);
    toast.success("Sticker saved!");
  }

  // Beta feedback bug: "The replied-message preview in group chats shows the wrong sender name."
  // The old version resolved "the other participant" in the conversation regardless of who
  // actually sent `m` — in a group that's whichever non-self uid happened to be found first, so
  // every reply showed the same wrong name. This resolves the name from `m.senderId` itself
  // (via the SAME nickname-then-participantName lookup the message bubbles already render with),
  // so it's correct for both 1:1 and group threads and for whichever member's message was tapped.
  function senderNameOf(m: DMMessage): string {
    if (user && m.senderId === user.uid) return "You";
    const convo = conversations.find((c) => c.id === m.conversationId);
    return (user && convo?.nicknames?.[user.uid]?.[m.senderId]) ?? convo?.participantNames?.[m.senderId] ?? "Reader";
  }

  // Beta feedback: "Tap replied message to scroll to original" + in-chat search result jumps —
  // both funnel through here so the highlight/scroll behavior is identical either way.
  function scrollToMessage(messageId: string) {
    const element = document.getElementById(`message-${messageId}`);
    if (!element) return;
    element.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMessageId(messageId);
    setTimeout(() => setHighlightedMessageId((cur) => (cur === messageId ? null : cur)), 2000);
  }

  // Beta feedback: "Search in active chats." Matches plain-text messages in the OPEN thread only
  // (case-insensitive substring) — media captions/system messages aren't searched, same as most
  // chat apps. Ordered oldest-to-newest so "next"/"prev" read the same direction as the thread.
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return messages.filter((m) => !m.isSystem && !m.isDeleted && !m.viewSettings && m.text?.toLowerCase().includes(q)).map((m) => m.id);
  }, [messages, searchQuery]);

  useEffect(() => {
    setCurrentResultIndex(0);
  }, [searchQuery]);

  useEffect(() => {
    if (searchResults.length === 0) return;
    const id = searchResults[Math.min(currentResultIndex, searchResults.length - 1)];
    scrollToMessage(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentResultIndex, searchResults]);

  function nextResult() {
    if (searchResults.length === 0) return;
    setCurrentResultIndex((i) => (i + 1) % searchResults.length);
  }
  function prevResult() {
    if (searchResults.length === 0) return;
    setCurrentResultIndex((i) => (i - 1 + searchResults.length) % searchResults.length);
  }
  function closeSearch() {
    setIsSearchOpen(false);
    setSearchQuery("");
    setCurrentResultIndex(0);
  }

  useEffect(() => {
    if (!isSearchOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") closeSearch();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSearchOpen]);

  useEffect(() => {
    // Drafts survive a reload (per account, on this device) and show as "Draft:" in the chat list.
    const key = user ? `ileotaku-dm-drafts:${user.uid}` : null;
    if (key && !draftsLoadedRef.current) {
      draftsLoadedRef.current = true;
      try {
        const saved = JSON.parse(window.localStorage.getItem(key) ?? "{}") as Record<string, string>;
        for (const [id, value] of Object.entries(saved)) if (!conversationDraftsRef.current.has(id)) conversationDraftsRef.current.set(id, value);
      } catch {
        // Corrupt or unavailable storage: start fresh.
      }
    }
    const snapshot = Object.fromEntries([...conversationDraftsRef.current].filter(([, v]) => v.trim()));
    if (key) {
      try {
        window.localStorage.setItem(key, JSON.stringify(snapshot));
      } catch {
        // Not persisted.
      }
    }
    setDrafts(snapshot);
    setText(selectedId ? (conversationDraftsRef.current.get(selectedId) ?? "") : "");
    setMentionQuery(null);
    setReplyingTo(null);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
        textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, MAX_TEXTAREA_HEIGHT) + "px";
      }
    });
  }, [selectedId, user]);

  // Inbox search shortcut, without hijacking shortcuts while typing in a
  // message or any other field. Escape clears the global inbox search.
  useEffect(() => {
    function inboxShortcuts(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        sidebarInputRef.current?.focus();
        sidebarInputRef.current?.select();
      }
    }
    window.addEventListener("keydown", inboxShortcuts);
    return () => window.removeEventListener("keydown", inboxShortcuts);
  }, []);

  // Switching threads with search open would otherwise search the NEW thread's messages under a
  // stale query, or land a highlight/scroll from the old one — closing it is the simplest correct
  // reset, same as most chat apps do on thread switch.
  useEffect(() => {
    closeSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  function highlightText(content: string, query: string) {
    if (!query) return content;
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = content.split(new RegExp(`(${escaped})`, "gi"));
    return parts.map((part, i) =>
      part.toLowerCase() === query.toLowerCase() ? (
        <mark key={i} className="rounded-sm bg-gold/30 text-inherit">
          {part}
        </mark>
      ) : (
        part
      )
    );
  }

  if (authLoading || !user) {
    return (
      <div className="flex h-[100dvh] flex-col p-4">
        <Skeleton className="h-full w-full rounded-2xl" />
      </div>
    );
  }

  const selected = conversations.find((c) => c.id === selectedId);
  const isGroupThread = selected?.type === "group";
  const otherUid = selected?.participants.find((id) => id !== user.uid);
  const otherName = isGroupThread ? selected?.name ?? "Group" : (otherUid && selected?.participantNames?.[otherUid]) || "Reader";
  // DM Feature Overhaul (Part E): a nickname is private to whoever set it — it stands in for the
  // real display name in the thread header (and anywhere else this component shows the contact's
  // name) for the viewer who set it, nobody else, and only for a 1:1 thread (a group's own name
  // isn't a "contact" to nickname).
  const displayName =
    !isGroupThread && user && otherUid && selected?.nicknames?.[user.uid]?.[otherUid]
      ? selected.nicknames[user.uid][otherUid]
      : otherName;
  const otherPhoto = isGroupThread ? selected?.photoURL : otherUid ? selected?.participantPhotos?.[otherUid] : undefined;
  const blockedByMe = !isGroupThread && otherUid ? blockedUids.has(otherUid) : false;
  const conversationBlocked = blockedByMe || blockingMe;

  const searchFiltered = sidebarQuery.trim()
    ? conversations.filter((c) => {
        if (c.type === "group") return (c.name ?? "").toLowerCase().includes(sidebarQuery.trim().toLowerCase());
        const other = c.participants.find((id) => id !== user.uid) ?? "";
        const name = c.participantNames?.[other] ?? "";
        return name.toLowerCase().includes(sidebarQuery.trim().toLowerCase());
      })
    : conversations;
  // DM Feature Overhaul (Part I): archived conversations move into their own collapsed section
  // rather than the main list — getConversations/subscribeToConversations don't filter archivedBy
  // out (unlike hiddenFor, which really does hide), since "archived" is a display bucket, not a
  // removal.
  const filteredConversations = searchFiltered
    .filter((c) =>
      !c.archivedBy?.[user.uid] &&
      (inboxFilter === "all" ||
        (inboxFilter === "unread" && (c.unreadCounts?.[user.uid] ?? 0) > 0) ||
        (inboxFilter === "groups" && c.type === "group"))
    )
    // Pinned chats first (most recently pinned on top), then everything else by latest message.
    .sort((a, b) => {
      const pa = a.pinnedBy?.[user.uid] ?? "";
      const pb = b.pinnedBy?.[user.uid] ?? "";
      if (pa || pb) return pb.localeCompare(pa);
      return 0;
    });
  const totalUnreadThreads = conversations.filter(c =>
    !c.archivedBy?.[user.uid] && (c.unreadCounts?.[user.uid] ?? 0) > 0
  ).length;
  const archivedConversations = searchFiltered.filter((c) => !!c.archivedBy?.[user.uid]);

  // Date-separated message groups: an entry is either a message or a "day changed" marker.
  // Messages this viewer chose "delete for me" on never even enter the list — everyone else's
  // view (including a second "delete for everyone" later) is untouched.
  const visibleMessages = messages.filter((m) => !m.deletedFor?.includes(user.uid));

  // Remember how many were unread when this conversation opened (before it's marked read), for the
  // "N unread messages" divider. Derived during render, React's pattern for state that follows a prop.
  if (selectedId && unreadAnchor?.convo !== selectedId) {
    const opened = conversations.find((c) => c.id === selectedId);
    if (opened) setUnreadAnchor({ convo: selectedId, count: opened.unreadCounts?.[user.uid] ?? 0 });
  }
  const unreadCount = unreadAnchor?.convo === selectedId ? unreadAnchor.count : 0;
  // The first unread message: walk back over the newest `unreadCount` messages from others.
  let firstUnreadId: string | null = null;
  if (unreadCount > 0) {
    let left = unreadCount;
    for (let i = visibleMessages.length - 1; i >= 0 && left > 0; i--) {
      const m = visibleMessages[i];
      if (m.senderId !== user.uid && !m.isSystem) {
        left--;
        firstUnreadId = m.id;
      }
    }
  }

  const messageItems: (
    | { kind: "separator"; label: string; key: string }
    | { kind: "unread"; count: number; key: string }
    | { kind: "message"; message: DMMessage }
  )[] = [];
  let lastDay = "";
  for (const m of visibleMessages) {
    const label = dayLabel(m.createdAt, locale);
    if (label !== lastDay) {
      messageItems.push({ kind: "separator", label, key: `sep-${m.id}` });
      lastDay = label;
    }
    if (m.id === firstUnreadId) messageItems.push({ kind: "unread", count: unreadCount, key: `unread-${m.id}` });
    messageItems.push({ kind: "message", message: m });
  }

  // Consecutive messages from one person within a few minutes form a group: tight spacing, one
  // avatar and name, and bubble corners that join up (first/middle/last), like Messenger/Telegram.
  const groupPos = new Map<string, { first: boolean; last: boolean }>();
  const joins = (a: (typeof messageItems)[number] | undefined, b: (typeof messageItems)[number] | undefined) =>
    a?.kind === "message" &&
    b?.kind === "message" &&
    !a.message.isSystem &&
    !b.message.isSystem &&
    a.message.senderId === b.message.senderId &&
    Math.abs(Date.parse(b.message.createdAt) - Date.parse(a.message.createdAt)) < GROUP_WINDOW_MS;
  messageItems.forEach((item, i) => {
    if (item.kind !== "message") return;
    groupPos.set(item.message.id, { first: !joins(messageItems[i - 1], item), last: !joins(item, messageItems[i + 1]) });
  });

  // Messages from others that arrived below where the viewer has scrolled to.
  const markerIndex = bottomMarker ? visibleMessages.findIndex((m) => m.id === bottomMarker) : -1;
  const unseenBelow = markerIndex >= 0 ? visibleMessages.slice(markerIndex + 1).filter((m) => m.senderId !== user.uid && !m.isSystem).length : 0;

  function handleThreadScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = distance < 160;
    const away = distance > 320;
    if (away !== showJump) setShowJump(away);
    const newest = visibleMessages[visibleMessages.length - 1]?.id ?? null;
    if (nearBottomRef.current && newest !== bottomMarker) setBottomMarker(newest);
  }

  function jumpToLatest() {
    const el = messagesContainerRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  function quickReact(m: DMMessage) {
    if (m.isSystem || m.isDeleted) return;
    const already = m.reactions?.find((r) => r.emoji === QUICK_REACTION)?.uids.includes(user!.uid);
    if (!already) {
      setHeartBurst(m.id);
      setTimeout(() => setHeartBurst((v) => (v === m.id ? null : v)), 700);
    }
    void handleReact(m, QUICK_REACTION);
  }

  return (
    <div data-ileotaku-dm-area className="flex h-[100dvh] min-w-0 flex-col overflow-hidden bg-[radial-gradient(circle_at_top_left,rgba(212,168,67,.06),transparent_45%)] [padding-bottom:env(safe-area-inset-bottom)]">
      {/* Beta feedback: "make the whole page the dm thing, redo the UI... make everything
          responsive too." A slim, borderless top bar — SiteChrome no longer renders the site
          Navbar on this route (same immersive treatment /feed and /reader already get), so this
          is also this page's only way back to the rest of the site now. */}
      <div className={`flex shrink-0 items-center justify-between gap-4 border-b border-gold/10 bg-gradient-to-r from-bg2 via-bg to-bg2 px-3 py-3 shadow-sm sm:px-5 ${selectedId ? "hidden sm:flex" : "flex"}`}>
        <div className="flex items-center gap-3">
          <Link href="/" aria-label={ui("Back to home")} className="text-muted hover:text-text">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div className="flex items-center gap-2"><h1 className="font-cinzel text-xl text-text">{tChat("messages")}</h1>{totalUnreadThreads > 0 && <span className="rounded-full border border-gold/25 bg-gold/10 px-2 py-0.5 font-syne text-[10px] font-bold text-gold">{totalUnreadThreads} new</span>}</div>
        </div>
        <button type="button" onClick={() => setComposeOpen(true)} className="btn-primary text-sm" aria-label={ui("New message")} data-menu-action="dm-new">
          <Plus className="h-4 w-4" /> New
        </button>
      </div>
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] sm:grid-cols-[minmax(230px,280px)_minmax(0,1fr)] lg:grid-cols-[minmax(280px,320px)_minmax(0,1fr)]">
        <div className={`min-w-0 flex-col overflow-y-auto overscroll-contain border-r border-gold/15 bg-gradient-to-b from-bg2 via-[#140f0d] to-bg ${selectedId ? "hidden sm:flex" : "flex"}`}>
          <div className="sticky top-0 z-10 border-b border-gold/15 bg-bg2/95 p-4 shadow-[0_8px_28px_rgba(0,0,0,.18)] backdrop-blur-lg">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                ref={sidebarInputRef}
                data-menu-action="dm-search"
                value={sidebarQuery}
                onChange={(e) => setSidebarQuery(e.target.value)}
                placeholder={tChat("search")}
                className="input-base w-full rounded-2xl border-gold/20 bg-bg/75 pl-9 text-[16px] shadow-inner focus:border-gold/50 sm:text-sm"
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-2" aria-label="Inbox filters">
              {([
                { key: "all", label: "All" },
                { key: "unread", label: "Unread" },
                { key: "groups", label: "Groups" },
              ] as const).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={inboxFilter === item.key}
                  data-menu-action={`dm-filter-${item.key}`}
                  onClick={() => setInboxFilter(item.key)}
                  className={"rounded-full border px-3 py-1.5 font-syne text-xs transition-colors " +
                    (inboxFilter === item.key ? "border-clay bg-clay text-ivory" : "border-bg4 bg-bg3 text-muted hover:border-clay/60 hover:text-text")}
                >
                  {item.label}{item.key === "unread" && totalUnreadThreads > 0 ? " (" + totalUnreadThreads + ")" : ""}
                </button>
              ))}
            </div>
          </div>

          {loadingConvos ? (
            <div className="flex flex-col gap-2 p-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16 w-full rounded-xl" />
              ))}
            </div>
          ) : conversations.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <span className="text-4xl">💬</span>
              <p className="font-cinzel text-sm text-text">{ui("No conversations yet")}</p>
              <p className="font-noto text-xs text-muted">{ui("Find someone to message")}</p>
              <Link href="/search?tab=people" className="btn-primary mt-2 text-xs">
                Search
              </Link>
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-7 text-center">
              <p className="font-syne text-sm font-semibold text-text">
                {inboxFilter === "unread" ? "You're all caught up" : inboxFilter === "groups" ? "No groups here" : "No matching conversations"}
              </p>
              <p className="font-noto text-xs text-muted">{inboxFilter === "unread" ? "New messages will appear here." : "Try another search or filter."}</p>
              <button type="button" onClick={() => { setInboxFilter("all"); setSidebarQuery(""); }} className="btn-ghost text-xs">{ui("Show all chats")}</button>
            </div>
          ) : (
            filteredConversations.map((c) => {
              const isGroup = c.type === "group";
              const other = c.participants.find((id) => id !== user.uid) ?? "";
              // DM Feature Overhaul (Part E): the conversation list shows a saved nickname too.
              const name = isGroup ? c.name ?? "Group" : c.nicknames?.[user.uid]?.[other] ?? c.participantNames?.[other] ?? "Reader";
              const photo = isGroup ? c.photoURL : c.participantPhotos?.[other];
              const unread = c.unreadCounts?.[user.uid] ?? 0;
              const typingHere = c.id === selectedId && typingUids.length > 0;
              const typingLabel = isGroup
                ? typingUids.length === 1
                  ? `${c.participantNames?.[typingUids[0]] ?? "Someone"} is typing...`
                  : `${typingUids.length} people are typing...`
                : `${name} is typing...`;
              const pinned = !!c.pinnedBy?.[user.uid];
              const mute = c.mutedBy?.[user.uid];
              const muted = !!mute && (mute.until === "forever" || Date.parse(mute.until) > Date.now());
              const draft = c.id !== selectedId ? drafts[c.id]?.trim() : "";
              return (
                <InboxSwipeRow
                  key={c.id}
                  pinned={pinned}
                  open={openRowId === c.id}
                  onOpenChange={(o) => setOpenRowId(o ? c.id : null)}
                  onPin={() => void handleTogglePinChat(c)}
                  onArchive={() => archiveConversation(c.id, user.uid)}
                  onDelete={() => handleHideConversation(c.id)}
                >
                <button
                  type="button"
                  onClick={() => setSelectedId(c.id)}
                  data-testid="conversation-row"
                  className={`flex w-full min-w-0 items-center gap-3 rounded-2xl border border-transparent py-3 pl-3 pr-3 text-left transition-[background-color,border-color,box-shadow] hover:border-gold/10 hover:bg-gold/5 ${
                    selectedId === c.id ? "border-gold/25 bg-gradient-to-r from-clay/20 via-gold/10 to-bg2/30 shadow-[inset_3px_0_0_#c4622d,0_5px_20px_rgba(0,0,0,.14)]" : ""
                  }`}
                >
                  {/* The avatar draws its own story ring (outside any aura), so this wrapper doesn't. */}
                  <div className="relative flex shrink-0 rounded-full">
                    {isGroup ? (
                      photo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img loading="lazy" src={photo} alt={name} className="h-10 w-10 rounded-full object-cover" />
                      ) : (
                        <div
                          className="flex h-10 w-10 items-center justify-center rounded-full font-syne text-xs font-bold text-white"
                          style={{ background: stringToColor(name) }}
                        >
                          {initials(name)}
                        </div>
                      )
                    ) : (
                      <Avatar uid={other} photoURL={photo} displayName={name} size={40} />
                    )}
                    {!isGroup && playingByUid[other] && (
                      <span
                        aria-label="Currently playing on Spotify"
                        className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-bg2 bg-green-500"
                      />
                    )}
                    {!isGroup && statusByUid[other]?.isOnline && (
                      <span
                        aria-label={ui("Online")}
                        className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-bg2 bg-gold"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1">
                        <span className={`truncate font-syne text-sm text-text ${unread > 0 ? "font-bold" : "font-semibold"}`}>{name}</span>
                        {!isGroup && <VerificationBadge user={otherParticipantProfiles.get(other)} size={12} />}
                        {!isGroup && <BirthdayBadge birthday={otherParticipantProfiles.get(other)?.birthday} size={12} />}
                      </span>
                      <span className={`shrink-0 font-noto text-[10px] ${unread > 0 && !muted ? "font-semibold text-clay2" : "text-muted"}`}>
                        {formatInboxTimestamp(c.lastMessageAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`flex min-w-0 items-center gap-1 truncate font-noto text-xs ${typingHere ? "italic text-clay2" : unread > 0 ? "text-text" : "text-muted"}`}
                      >
                        {/* Beta feedback: "Show tick indicators next to last message in
                            conversation list" — only for a message the viewer themselves sent. */}
                        {!typingHere && !draft && c.lastMessage && c.lastSenderId === user.uid && (
                          <MessageTicks
                            message={{ senderId: c.lastSenderId, seenBy: (c.lastMessageSeenBy ?? []).map((uid) => ({ uid, seenAt: "" })) }}
                            isSenderPlatinum={profile?.isPlatinum === true}
                            isOtherOnline={!isGroup ? statusByUid[other]?.isOnline : undefined}
                            isGroup={isGroup}
                            participants={c.participants}
                            bubbleColor={c.participantColors?.[user.uid] ?? profile?.dmPreferences?.bubbleColor}
                            className="shrink-0"
                          />
                        )}
                        <span className="truncate">
                          {typingHere ? (
                            typingLabel
                          ) : draft ? (
                            <>
                              <span className="font-semibold text-clay2">Draft: </span>
                              {truncate(draft, 36)}
                            </>
                          ) : isGroup
                              ? c.lastMessage
                                ? `${c.participantNames?.[c.lastSenderId] ?? ""}: ${truncate(c.lastMessage, 30)}`
                                : `${(c.participants ?? []).length} members`
                              : c.lastMessage
                                ? truncate(c.lastMessage, 40)
                                : "Say hello 👋"}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {muted && <BellOff className="h-3 w-3 text-muted" aria-label="Muted" />}
                        {pinned && <Pin className="h-3 w-3 rotate-45 text-gold" aria-label="Pinned" data-testid="pinned-chat" />}
                        {unread > 0 && (
                          <span
                            className={`flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 font-syne text-[10px] font-bold ${
                              muted ? "bg-bg5 text-muted" : "bg-clay text-ivory shadow-[0_0_10px_rgba(196,98,45,0.45)]"
                            }`}
                          >
                            {unread > 99 ? "99+" : unread}
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                </button>
                </InboxSwipeRow>
              );
            })
          )}

          {/* DM Feature Overhaul (Part I): collapsed by default. */}
          {archivedConversations.length > 0 && (
            <div className="border-t border-bg4">
              <button
                type="button"
                onClick={() => setArchivedOpen((o) => !o)}
                className="flex w-full items-center justify-between px-4 py-3 font-syne text-xs font-semibold text-muted"
              >
                <span className="flex items-center gap-1.5">
                  <Archive className="h-3.5 w-3.5" /> Archived ({archivedConversations.length})
                </span>
                <ChevronRight className={`h-3.5 w-3.5 transition-transform ${archivedOpen ? "rotate-90" : ""}`} />
              </button>
              {archivedOpen &&
                archivedConversations.map((c) => {
                  const isGroup = c.type === "group";
                  const other = c.participants.find((id) => id !== user.uid) ?? "";
                  const name = isGroup ? c.name ?? "Group" : c.nicknames?.[user.uid]?.[other] ?? c.participantNames?.[other] ?? "Reader";
                  const photo = isGroup ? c.photoURL : c.participantPhotos?.[other];
                  return (
                    <div key={c.id} className="group relative flex items-center gap-3 border-b border-bg4 py-3 pl-4 pr-10 opacity-70">
                      {photo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img loading="lazy" src={photo} alt={name} className="h-10 w-10 shrink-0 rounded-full object-cover" />
                      ) : (
                        <div
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-syne text-xs font-bold text-white"
                          style={{ background: stringToColor(name) }}
                        >
                          {initials(name)}
                        </div>
                      )}
                      <span className="min-w-0 flex-1 truncate font-syne text-sm font-semibold text-text">{name}</span>
                      <button
                        type="button"
                        onClick={() => unarchiveConversation(c.id, user.uid)}
                        aria-label="Unarchive conversation"
                        className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-text"
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
            </div>
          )}
        </div>

        <div className={`h-full min-h-0 flex-col overflow-hidden ${selectedId ? "flex" : "hidden sm:flex"}`}>
          {!selectedId ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="font-noto text-sm text-muted">{ui("Select a conversation or start a new one.")}</p>
              <button type="button" onClick={() => setComposeOpen(true)} className="btn-primary text-sm">
                <Search className="h-4 w-4" /> Find someone
              </button>
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-2 border-b border-gold/15 bg-gradient-to-r from-bg2 via-bg2/95 to-bg px-2.5 py-3 shadow-[0_4px_22px_rgba(0,0,0,.16)] sm:gap-3 sm:px-4 sm:py-3.5" data-testid="dm-header">
                {/* Beta feedback: "Add a go back icon beside active chats profiles... before
                    their avatar." Was mobile-only (deselecting has nowhere else to go on desktop
                    since the sidebar's always visible there) — now shown whenever a conversation
                    is open, on both: desktop just deselects back to the empty state instead of
                    switching views, same handler either way. */}
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="shrink-0 text-muted hover:text-text"
                  aria-label="Back to conversations"
                  data-menu-action="dm-back"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                {isGroupThread ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setGroupInfoOpen(true)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      {otherPhoto ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img loading="lazy" src={otherPhoto} alt={otherName} className="h-8 w-8 shrink-0 rounded-full object-cover" />
                      ) : (
                        <div
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-syne text-[10px] font-bold text-white"
                          style={{ background: stringToColor(otherName) }}
                        >
                          {initials(otherName)}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1 font-syne text-sm font-semibold text-text">
                          <span className="truncate">{otherName}</span>
                          {selected?.verifiedGroup && <BadgeCheck data-testid="group-verified-badge" aria-label="Verified group" className="h-3.5 w-3.5 shrink-0 text-plat" />}
                        </span>
                        <span className="font-noto text-xs text-muted">
                          {typingUids.length > 0
                            ? typingUids.length === 1
                              ? `${selected?.participantNames?.[typingUids[0]] ?? "Someone"} is typing...`
                              : `${typingUids.length} people are typing...`
                            : `${(selected?.participants ?? []).length} members`}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsSearchOpen((s) => !s)}
                      aria-label={ui("Search messages")}
                      data-menu-action="dm-search-thread"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-transparent text-muted transition-colors hover:border-gold/20 hover:bg-gold/10 hover:text-gold"
                    >
                      <Search className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setGroupInfoOpen(true)}
                      aria-label={ui("Group info")}
                      data-menu-action="dm-info"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-text"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                ) : (
                  <>
                    <div className="relative shrink-0">
                      <Avatar uid={otherUid} photoURL={otherPhoto} displayName={otherName} size={32} />
                      {otherUid && statusByUid[otherUid]?.isOnline && (
                        <span
                          aria-label="Online"
                          className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-bg ${
                            otherProfile?.isPlatinum ? "bg-plat" : "bg-gold"
                          }`}
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      {/* Beta feedback: "Mobile view of dms, an active dm... the name, username,
                          verification and everything is jammed up there." On a phone the name keeps
                          the whole first line (truncating with an ellipsis, badges never squashed) and
                          the @handle drops to the second line beside the status; from sm: up it's the
                          old single line. */}
                      <button
                        type="button"
                        onClick={() => otherUid && setContactInfoOpen(true)}
                        className="flex min-w-0 max-w-full items-center gap-1 text-left font-syne text-sm font-semibold text-text"
                        data-testid="dm-header-name"
                      >
                        <FlairName uid={otherUid} className="min-w-0 truncate">{displayName}</FlairName>
                        <span className="flex shrink-0 items-center gap-1">
                          <VerificationBadge user={otherProfile} size={14} />
                          <PlatinumBadge isPlatinum={otherProfile?.isPlatinum} className="h-3.5 w-3.5" />
                          <BirthdayBadge birthday={otherProfile?.birthday} size={14} />
                        </span>
                        {otherProfile?.handle && (
                          <span className="ml-1 hidden shrink-0 font-noto text-xs font-normal text-muted sm:inline">@{otherProfile.handle}</span>
                        )}
                      </button>
                      {typingUids.length > 0 ? (
                        <p className="truncate font-noto text-xs italic text-clay2">{ui("typing...")}</p>
                      ) : (
                        otherUid && (
                          <p className="truncate font-noto text-xs text-muted" data-testid="dm-header-sub">
                            {statusByUid[otherUid] && statusLabel(statusByUid[otherUid])
                              ? statusLabel(statusByUid[otherUid])
                              : otherProfile?.handle
                                ? `@${otherProfile.handle}`
                                : ""}
                          </p>
                        )
                      )}
                      {otherUid && (
                        <div className="hidden sm:block">
                          <SpotifyMiniPlayer uid={otherUid} />
                        </div>
                      )}
                    </div>
                    {/* PART 5 — voice calls: a 1:1 call from a direct conversation (groups get their
                        own mesh call button below). */}
                    {otherUid && !blockingMe && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleStartCall(otherUid, otherName, otherPhoto, "video")}
                          aria-label={ui("Video call")}
                          data-menu-action="dm-video-call"
                          data-testid="dm-video-call"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-text"
                        >
                          <Video className="h-[18px] w-[18px]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartCall(otherUid, otherName, otherPhoto, "voice")}
                          aria-label={ui("Voice call")}
                          data-menu-action="dm-voice-call"
                          data-testid="dm-voice-call"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-text"
                        >
                          <Phone className="h-4 w-4" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsSearchOpen((s) => !s)}
                      aria-label="Search messages"
                      data-menu-action="dm-search-thread"
                      className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-text sm:flex"
                    >
                      <Search className="h-4 w-4" />
                    </button>
                    {/* Beta feedback: "Add the same pattern for direct messages" — groups' own
                        chevron opens GroupInfoPanel; this is the 1:1 equivalent, opening
                        ContactInfoPanel (which now also owns Block/Report, moved out of the
                        header and the three-dot menu). */}
                    {otherUid && (
                      <button
                        type="button"
                        onClick={() => setContactInfoOpen(true)}
                        aria-label={ui("Contact info")}
                        data-menu-action="dm-info"
                        className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-text sm:flex"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    )}
                  </>
                )}

                {/* Group voice calls: rings every member (up to six on the call), or joins the call
                    already running in this group. */}
                {isGroupThread && (
                  <Tooltip position="bottom" content={liveGroupCall ? "Join group call" : "Start group voice call"}>
                    <button
                      type="button"
                      onClick={handleGroupCallButton}
                      disabled={callBusy}
                      aria-label={liveGroupCall ? "Join group call" : "Group voice call"}
                      data-testid="group-call-button"
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-bg4 disabled:opacity-50 ${
                        liveGroupCall ? "text-green-500" : "text-muted hover:text-text"
                      }`}
                    >
                      {callBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
                    </button>
                  </Tooltip>
                )}

                {/* DM Feature Overhaul (Part H): "Show a timer icon in thread header when
                    disappearing messages is active." */}
                {selected?.disappearingMessages?.enabled && (
                  <Tooltip position="bottom" content="Disappearing messages are on">
                    <span className="shrink-0 text-muted">
                      <Clock className="h-4 w-4" />
                    </span>
                  </Tooltip>
                )}

                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setHeaderMenuOpen((o) => !o)}
                    aria-label="Conversation options"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-text"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                  {headerMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setHeaderMenuOpen(false)} />
                      <div className="glass absolute right-0 top-full z-20 mt-1 w-48 overflow-hidden rounded-xl p-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            setIsSearchOpen(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4 sm:hidden"
                        >
                          <Search className="h-4 w-4" /> Search
                        </button>
                        {/* DM Feature Overhaul (Part F). */}
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            setDmSettingsOpen(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                        >
                          <Settings className="h-4 w-4" /> Chat Settings
                        </button>
                        {/* Only when disappearing messages are on — otherwise there is nothing to keep. */}
                        {selected?.disappearingMessages?.enabled && (
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              setKeptPanelOpen(true);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                          >
                            <Bookmark className="h-4 w-4" /> Kept Messages
                          </button>
                        )}
                        {/* DM Feature Overhaul (Part I). */}
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            if (selectedId && user) archiveConversation(selectedId, user.uid).then(() => setSelectedId(null));
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                        >
                          <Archive className="h-4 w-4" /> Archive
                        </button>
                        {/* Beta feedback: "...and also a clear conversation button." */}
                        <button
                          type="button"
                          onClick={handleClearConversation}
                          disabled={clearing}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-clay2 hover:bg-bg4 disabled:opacity-50"
                        >
                          {clearing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                          Clear conversation
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Beta feedback: "Search in active chats." Slides down below the header; works the
                  same in direct and group threads since it's keyed off `messages` (the open
                  thread's own list), not anything group/1:1-specific. */}
              {isSearchOpen && (
                <div className="flex shrink-0 items-center gap-3 border-b border-bg4 bg-bg2 px-4 py-2">
                  <Search className="h-4 w-4 shrink-0 text-muted" />
                  <input
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={ui("Search messages...")}
                    className="flex-1 bg-transparent font-noto text-sm text-text placeholder:text-muted outline-none"
                  />
                  {searchQuery.trim() && (
                    <div className="flex shrink-0 items-center gap-2 font-noto text-xs text-muted">
                      <span>
                        {searchResults.length === 0 ? 0 : currentResultIndex + 1} of {searchResults.length}
                      </span>
                      <button type="button" onClick={prevResult} aria-label="Previous result" disabled={searchResults.length === 0} className="hover:text-text disabled:opacity-40">
                        <ChevronUp className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={nextResult} aria-label="Next result" disabled={searchResults.length === 0} className="hover:text-text disabled:opacity-40">
                        <ChevronDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  <button type="button" onClick={closeSearch} aria-label="Close search" className="shrink-0 text-muted hover:text-text">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              {/* Pinned messages: the newest pin; tap to jump to it, tap again to cycle through pins. */}
              {pinnedList.length > 0 && (
                <div data-testid="pinned-banner" className="flex shrink-0 items-center gap-2 border-b border-gold/10 bg-bg2/90 px-3 py-1.5 backdrop-blur-md">
                  <div className="flex h-8 flex-col justify-center gap-0.5" aria-hidden>
                    {pinnedList.map((p, i) => (
                      <span key={p.messageId} className={`w-[3px] flex-1 rounded-full ${i === pinIndex % pinnedList.length ? "bg-gold" : "bg-gold/25"}`} />
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const p = pinnedList[pinIndex % pinnedList.length];
                      scrollToMessage(p.messageId);
                      setPinIndex((i) => i + 1);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="flex items-center gap-1 font-noto text-[11px] font-semibold text-gold2">
                      <Pin className="h-3 w-3" />
                      {pinnedList.length > 1 ? `Pinned message ${(pinIndex % pinnedList.length) + 1} of ${pinnedList.length}` : "Pinned message"}
                    </p>
                    <p className="truncate font-noto text-xs text-text">
                      <span className="text-muted">{pinnedList[pinIndex % pinnedList.length].senderName}: </span>
                      {pinnedList[pinIndex % pinnedList.length].preview}
                    </p>
                  </button>
                  {canPin && (
                    <button
                      type="button"
                      onClick={() => {
                        const p = pinnedList[pinIndex % pinnedList.length];
                        if (selectedId) void unpinMessage(selectedId, p.messageId).catch(() => toast.error("Couldn't unpin."));
                      }}
                      aria-label="Unpin message"
                      className="shrink-0 rounded-full p-1.5 text-muted hover:bg-bg4 hover:text-text"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              )}

              {/* Group voice calls: a call is running in this group and I'm not on it. */}
              {isGroupThread && liveGroupCall && myGroupCallId !== liveGroupCall.callId && (
                <div
                  data-testid="group-call-banner"
                  className="flex items-center justify-between gap-3 border-b border-bg4 bg-green-600/15 px-4 py-2"
                >
                  <p className="flex min-w-0 items-center gap-2 font-noto text-sm text-text">
                    <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-green-500" />
                    <span className="truncate">
                      Group call in progress · {Object.values(liveGroupCall.participants).filter((p) => p.status === "joined").length} on the call
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={handleGroupCallButton}
                    disabled={callBusy || groupCallPhase !== "idle"}
                    data-testid="group-call-join"
                    className="shrink-0 rounded-full bg-green-600 px-3.5 py-1 font-noto text-xs font-semibold text-ivory hover:bg-green-500 disabled:opacity-50"
                  >
                    Join
                  </button>
                </div>
              )}

              {/* DM Feature Overhaul (Part B): the wallpaper (same for every participant, live via
                  onSnapshot on the conversation doc itself) renders as this container's own
                  background — an image uses background-image/cover, a color/gradient just goes
                  straight into `background` since both are valid CSS values there. The blur
                  overlay sits on its own layer between the wallpaper and the actual message
                  content so bubbles stay crisp/readable regardless of the wallpaper. */}
              <div
                className="relative min-h-0 min-w-0 flex-1 bg-[radial-gradient(circle_at_15%_20%,rgba(196,98,45,.045),transparent_35%),radial-gradient(circle_at_90%_80%,rgba(212,168,67,.035),transparent_40%)]"
                onDragOver={handleComposerDragOver}
                onDragLeave={handleComposerDragLeave}
                onDrop={handleComposerDrop}
                style={
                  selected?.wallpaperUrl
                    ? selected.wallpaperType === "video"
                      ? { isolation: "isolate" }
                      : selected.wallpaperType === "image"
                      ? { backgroundImage: `url(${selected.wallpaperUrl})`, backgroundSize: "cover", backgroundPosition: "center" }
                      : { background: selected.wallpaperUrl }
                    : undefined
                }
              >
                {selected?.wallpaperType === "video" && selected.wallpaperUrl && <VideoWallpaper url={selected.wallpaperUrl} />}
                {composerDragActive && (
                  <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-gold bg-bg/90">
                    <p className="font-cinzel text-sm text-gold">{ui("Drop to send")}</p>
                  </div>
                )}
                {/* Beta feedback bug: "the blur moves alongside chats, it should be static." The
                    blur overlay used to be a child of the scrolling messages div itself — an
                    absolutely-positioned descendant's containing block scrolls right along with
                    that div's own content, so `inset-0` was anchored to the top of the whole
                    scrollable history, not the visible viewport, and the overlay drifted out of
                    view as soon as you scrolled. It now lives on this OUTER, non-scrolling
                    wrapper instead, with the actual overflow-y-auto div nested inside it, so the
                    overlay's containing block never moves. */}
                {selected?.wallpaperUrl && selected.wallpaperBlur && (
                  <div className="pointer-events-none absolute inset-0 bg-bg/40" style={{ backdropFilter: "blur(8px)" }} />
                )}
                <div
                  ref={messagesContainerRef}
                  onScroll={handleThreadScroll}
                  data-voice-scope
                  className="relative h-full min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-4 sm:px-4"
                >
                {/* Beta feedback: a birthday feature — "If you open a DM with someone on their
                    birthday: show a subtle banner at top of chat." Uses the nickname-aware
                    `displayName` (not the raw otherName) so it reads naturally either way. */}
                {!isGroupThread && isBirthdayToday(otherProfile?.birthday) && (
                  <div className="relative z-10 mb-3 flex items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-gold/20 to-clay/20 px-3 py-1.5 text-center font-noto text-[11px] text-text">
                    🎂 Today is {displayName}&apos;s birthday!
                  </div>
                )}
                {/* DM Feature Overhaul (Part H): "Disappearing messages are on..." banner. */}
                {selected?.disappearingMessages?.enabled && (
                  <div className="relative z-10 mb-3 flex items-center justify-center gap-1.5 rounded-full bg-bg2/90 px-3 py-1.5 text-center font-noto text-[11px] text-muted">
                    <Clock className="h-3 w-3 shrink-0" />
                    Disappearing messages are on — messages delete after{" "}
                    {selected.disappearingMessages.duration >= 86400000
                      ? `${Math.round(selected.disappearingMessages.duration / 86400000)} day(s)`
                      : `${Math.round(selected.disappearingMessages.duration / 3600000)} hour(s)`}
                  </div>
                )}
                <div className="relative z-10 flex flex-col" data-thread-content>
                  {messageItems.map((item) => {
                    if (item.kind === "separator") {
                      return (
                        <div key={item.key} className="sticky top-0 z-20 my-3 flex items-center justify-center first:mt-0">
                          <span className="rounded-full border border-white/5 bg-bg2/85 px-3 py-1 font-noto text-[10px] font-semibold uppercase tracking-wide text-muted shadow-sm backdrop-blur-md">
                            {item.label}
                          </span>
                        </div>
                      );
                    }
                    if (item.kind === "unread") {
                      return (
                        <div key={item.key} data-unread-divider className="my-3 flex items-center gap-3" data-testid="unread-divider">
                          <span className="h-px flex-1 bg-gradient-to-r from-transparent to-gold/40" />
                          <span className="rounded-full bg-gold/15 px-3 py-1 font-noto text-[11px] font-semibold text-gold2">
                            {item.count === 1 ? "1 unread message" : `${item.count} unread messages`}
                          </span>
                          <span className="h-px flex-1 bg-gradient-to-l from-transparent to-gold/40" />
                        </div>
                      );
                    }
                    const m = item.message;
                    const pos = groupPos.get(m.id) ?? { first: true, last: true };
                    if (m.isSystem) {
                      return (
                        <div key={m.id} className="my-2 flex flex-col items-center justify-center" data-testid="system-message">
                          <span className="rounded-full bg-bg3/60 px-3 py-1 text-center font-noto text-[11px] text-muted">
                            {m.text}
                          </span>
                          {/* Beta feedback: missed calls and other inline messages "should show timestamps too in a
                              subtle way below them." */}
                          <span className="mt-0.5 font-noto text-[9px] text-muted/60" data-testid="system-message-time">
                            {formatExactTime(m.createdAt)}
                          </span>
                        </div>
                      );
                    }
                    const isOwn = m.senderId === user.uid;
                    const isEditing = editingId === m.id;
                    // DM Feature Overhaul (Parts C/D): a sender's own bubbleStyle/bubbleColor
                    // (Platinum-exclusive, set from BubbleStylePicker/ChatColorPicker) overrides
                    // the plain default look — a chat-specific color (selected?.participantColors)
                    // takes priority over that sender's universal default, per the feature spec.
                    const senderPrefs = isOwn ? profile?.dmPreferences : senderProfiles.get(m.senderId)?.dmPreferences;
                    const bubbleStyleNum = selected?.participantBubbleStyles?.[m.senderId] ?? senderPrefs?.bubbleStyle;
                    const bubbleColor = selected?.participantColors?.[m.senderId] ?? senderPrefs?.bubbleColor;
                    // Beta feedback bug: "bubble styles all look the same" — the `message-bubble`
                    // class here has nothing to do with layout; it exists so globals.css's
                    // `.message-bubble.bubble-style-N` selectors have something to match (see the
                    // comment there for why a bare `.bubble-style-N` selector alone wasn't enough).
                    // Grouped corners: a lone bubble is round; in a run, the corners on the sender's side
                    // tighten where bubbles meet (first: bottom, middle: both, last: top).
                    const joinedCorners = isOwn
                      ? `${pos.first ? "" : "rounded-tr-[6px]"} ${pos.last ? "" : "rounded-br-[6px]"}`
                      : `${pos.first ? "" : "rounded-tl-[6px]"} ${pos.last ? "" : "rounded-bl-[6px]"}`;
                    const bubbleShape = bubbleStyleNum
                      ? `message-bubble bubble-style-${bubbleStyleNum} ${!isOwn ? "other" : ""} ${bubbleColor ? "" : isOwn ? "bg-clay text-ivory" : "bg-bg3 text-text"}`
                      : isOwn
                        ? `message-bubble rounded-[20px] ${joinedCorners} bg-gradient-to-br from-clay2 to-clay text-ivory shadow-[0_2px_10px_rgba(196,98,45,0.25)]`
                        : `message-bubble rounded-[20px] ${joinedCorners} border border-white/[0.06] bg-bg3 text-text shadow-[0_2px_8px_rgba(0,0,0,0.25)]`;
                    // `background` (not backgroundColor) so a gradient string works here too, not
                    // just a plain hex color — both are valid values for the shorthand.
                    // Styles 6 and 10 draw NO fill (outline / underline only), so the usual
                    // contrastTextColor-against-the-fill text color would be wrong — it'd put dark
                    // text on the near-black chat background. For those the chosen color becomes the
                    // text/outline color itself. `--bubble-color` feeds style 9's glow.
                    const isOutlineStyle = bubbleStyleNum === 6 || bubbleStyleNum === 10;
                    // Telegram-style media: a photo/video is the bubble itself (edge to edge, its caption laid
                    // over it) instead of sitting inside a padded text bubble. `captionInMedia` = the caption
                    // text is drawn by the media component, so it isn't rendered a second time below.
                    const captionInMedia = m.mediaType === "image" || m.mediaType === "video";
                    const isVisualMedia = captionInMedia && !m.replyTo;
                    // Plain text: the time and ticks sit inside the bubble's last line (WhatsApp style)
                    // instead of on a line of their own. Photos: they float over the picture.
                    const inlineMeta =
                      !isVisualMedia && !m.mediaType && !m.sharedMangaId && !m.sharedPostId && !m.viewSettings && !!m.text && !extractFirstUrl(m.text);
                    const overlayMeta = isVisualMedia && m.mediaType === "image";
                    // Voice notes: send time on the same line as the note's own length, bottom right.
                    const voiceMeta = m.mediaType === "voice" && !m.text && !m.viewSettings;
                    const metaText = overlayMeta ? "text-white/90" : isOwn ? "text-inherit opacity-70" : "text-muted";
                    const bubbleInlineStyle = bubbleColor
                      ? ({
                          background: bubbleColor,
                          color: isOutlineStyle && bubbleColor.startsWith("#") ? bubbleColor : contrastTextColor(bubbleColor),
                          "--bubble-color": bubbleColor.startsWith("#") ? bubbleColor : undefined,
                        } as CSSProperties)
                      : undefined;

                    // DM Feature Overhaul (Part E): a group sender's name is nickname-able too —
                    // nicknames[viewerUid][senderId] only ever shows a nickname the current
                    // viewer themselves set for that specific member, matching how it's private.
                    const senderName = isGroupThread
                      ? (user && selected?.nicknames?.[user.uid]?.[m.senderId]) ?? selected?.participantNames?.[m.senderId] ?? "Reader"
                      : displayName;
                    const senderPhoto = isGroupThread ? selected?.participantPhotos?.[m.senderId] : otherPhoto;

                    if (m.isDeleted) {
                      return (
                        <div
                          key={m.id}
                          id={`message-${m.id}`}
                          className={`flex items-end gap-2 ${pos.first ? "mt-2.5" : "mt-[3px]"} ${isOwn ? "justify-end" : "justify-start"} ${highlightedMessageId === m.id ? "message-highlight" : ""}`}
                        >
                          {isGroupThread && !isOwn && <Avatar uid={m.senderId} photoURL={senderPhoto} displayName={senderName} size={32} />}
                          <div className="max-w-[75%] rounded-2xl bg-bg3 px-4 py-2 font-noto text-sm italic text-muted">
                            {/* markViewOnceExpired (lib/dms.ts) sets this exact text for an expired
                                view-once/multi-view message — everything else that sets isDeleted
                                ("delete for everyone") leaves text alone, so this still falls back
                                correctly. */}
                            {m.text === "This message has expired" ? m.text : "This message was deleted"}
                          </div>
                        </div>
                      );
                    }

                    if (m.gift) {
                      return (
                        <div
                          key={m.id}
                          id={`message-${m.id}`}
                          className={`flex items-end gap-2 ${pos.first ? "mt-2.5" : "mt-[3px]"} ${isOwn ? "justify-end" : "justify-start"}`}
                        >
                          {isGroupThread && !isOwn && <Avatar uid={m.senderId} photoURL={senderPhoto} displayName={senderName} size={32} />}
                          <div className="w-[min(78%,320px)]">
                            {isGroupThread && !isOwn && <p className="mb-0.5 font-syne text-[11px] text-gold2">{senderName}</p>}
                            <GiftCommentCard gift={m.gift} />
                            <p className={`mt-0.5 font-noto text-[10px] text-muted ${isOwn ? "text-right" : ""}`}>
                              {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                            </p>
                          </div>
                        </div>
                      );
                    }

                    // Beta feedback: "Group view-once: delete per viewer, not for everyone." Once
                    // THIS viewer has left the chat having opened it, they're in viewSettings.hiddenFor
                    // — the message itself is still very much alive for anyone else who hasn't opened
                    // it yet, so it's only hidden for this one viewer, never touching m.isDeleted.
                    if (!isOwn && m.viewSettings?.hiddenFor?.includes(user.uid)) {
                      return (
                        <div key={m.id} id={`message-${m.id}`} className={`flex items-end gap-2 ${pos.first ? "mt-2.5" : "mt-[3px]"} ${isOwn ? "justify-end" : "justify-start"}`}>
                          <div className="flex items-center gap-1.5 rounded-2xl bg-bg3 px-4 py-2 font-noto text-sm italic text-muted opacity-40">
                            <EyeOff className="h-3.5 w-3.5 shrink-0" />
                            You&apos;ve viewed this message
                          </div>
                        </div>
                      );
                    }

                    return (
                      <SwipeToReply
                        key={m.id}
                        id={`message-${m.id}`}
                        onReply={() => handleReply(m)}
                        onDoubleTap={() => quickReact(m)}
                        disabled={isEditing}
                        data-testid="dm-row"
                        className={`group relative flex min-w-0 items-end ${pos.first ? "mt-2.5" : "mt-[3px]"} ${isOwn ? "justify-end" : "justify-start"} ${highlightedMessageId === m.id ? "message-highlight" : ""} ${
                          Date.now() - Date.parse(m.createdAt) < 4000 ? "animate-[dm-in_220ms_ease-out]" : ""
                        }`}
                      >
                        {isGroupThread && !isOwn &&
                          (pos.last ? (
                            <Avatar uid={m.senderId} photoURL={senderPhoto} displayName={senderName} size={32} className="mb-0.5 shrink-0" />
                          ) : (
                            <span className="w-8 shrink-0" aria-hidden />
                          ))}
                        <div
                          className={`relative flex min-w-0 max-w-[min(82%,38rem)] flex-col sm:max-w-[75%] ${menuForId === m.id ? "z-[45] scale-[1.02] transition-transform" : ""}`}
                          style={{ alignItems: isOwn ? "flex-end" : "flex-start" }}
                        >
                          {heartBurst === m.id && (
                            <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2 animate-[dm-heart_700ms_ease-out_forwards] text-5xl drop-shadow-lg">
                              ❤️
                            </span>
                          )}
                          {isGroupThread && !isOwn && pos.first && (
                            <span className="mb-0.5 ml-1 flex items-center gap-1 font-noto text-[11px] font-semibold text-muted">
                              {senderName}
                              {selected?.memberTags?.[m.senderId] && (
                                <span data-testid="message-member-tag" className="rounded-full bg-gold/15 px-1.5 py-px font-syne text-[9px] font-semibold uppercase tracking-wide text-gold2">
                                  {selected.memberTags[m.senderId]}
                                </span>
                              )}
                            </span>
                          )}
                          {/* Beta feedback: "Forwarded message indicator." 5+ forwards shows the
                              generic label instead of the original sender's name — WhatsApp's own
                              threshold, so a heavily-reforwarded message doesn't misleadingly point
                              at whoever it happened to be forwarded from most recently. */}
                          {m.forwardedFrom && (
                            <span className="mb-0.5 ml-1 flex items-center gap-1.5 font-noto text-xs italic text-muted opacity-60">
                              <Forward className="h-2.5 w-2.5" />
                              {m.forwardedFrom.forwardCount >= 5 ? "Forwarded many times" : `Forwarded from ${m.forwardedFrom.originalSenderName}`}
                            </span>
                          )}
                          <div
                            onContextMenu={(e) => handleContextMenu(e, m.id)}
                            onTouchStart={() => handleTouchStart(m.id)}
                            onTouchEnd={(e) => {
                              // The finger lifting after a long press must not "click" whatever menu
                              // item has just appeared under it.
                              if (longPressFiredRef.current) e.preventDefault();
                              handleTouchEnd();
                            }}
                            onTouchMove={handleTouchEnd}
                            style={bubbleInlineStyle}
                            data-testid="dm-bubble"
                            data-ileotaku-dm-bubble
                            data-message-id={m.id}
                            className={`relative w-full font-noto text-sm ${
                              isVisualMedia
                                ? `overflow-hidden rounded-[20px] ${joinedCorners} ${isOwn ? "bg-clay text-ivory" : "bg-bg3 text-text"}`
                                : `${inlineMeta ? "px-3.5 py-[7px]" : "px-3.5 py-2"} ${bubbleShape}`
                            }`}
                          >
                            {m.replyTo && (
                              <div
                                role="button"
                                tabIndex={0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  scrollToMessage(m.replyTo!.messageId);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") scrollToMessage(m.replyTo!.messageId);
                                }}
                                className={`mb-1.5 cursor-pointer border-l-2 pl-2 text-xs transition-opacity hover:opacity-80 ${
                                  // Beta feedback bug: bubble-color contrast. `text-ivory`/
                                  // `border-ivory` assumed every "own" bubble is dark — once a
                                  // light bubbleColor is picked, the outer bubble's own text
                                  // correctly flips via contrastTextColor (see bubbleInlineStyle
                                  // above), but these hardcoded ivory children didn't, leaving
                                  // white-on-white. `text-inherit`/`border-current` instead
                                  // follow whatever color the bubble actually resolved to.
                                  isOwn ? "border-current/40 text-inherit opacity-80" : "border-muted2 text-muted"
                                }`}
                              >
                                <p className="font-semibold">{m.replyTo.senderName}</p>
                                <p className="truncate">{m.replyTo.preview}</p>
                              </div>
                            )}

                            {isEditing ? (
                              <div className="flex min-w-[min(78vw,32rem)] max-w-[90vw] flex-col gap-3 rounded-xl border border-white/15 bg-black/15 p-3">
                                <label className="text-xs font-semibold opacity-80" htmlFor={`edit-message-${m.id}`}>Edit message</label>
                                <textarea
                                  id={`edit-message-${m.id}`}
                                  autoFocus
                                  value={editDraft}
                                  onChange={(e) => setEditDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") setEditingId(null);
                                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") void saveEdit(m.id);
                                  }}
                                  rows={6}
                                  maxLength={10000}
                                  className="min-h-36 w-full resize-y rounded-xl border border-white/25 bg-black/30 p-3 text-base leading-relaxed text-inherit outline-none focus:border-gold"
                                />
                                <div className="flex items-center justify-between gap-3 text-xs">
                                  <span className="opacity-65">Ctrl/⌘ + Enter to save · Esc to cancel</span>
                                  <button type="button" onClick={() => setEditingId(null)} className="underline">
                                    Cancel
                                  </button>
                                  <button type="button" onClick={() => saveEdit(m.id)} className="font-semibold underline">
                                    Save
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <ViewControlledMedia
                                  message={m}
                                  isOwn={isOwn}
                                  accentColor={bubbleColor && bubbleColor.startsWith("#") ? bubbleColor : undefined}
                                  conversationId={selectedId!}
                                  viewerUid={user.uid}
                                  onForward={m.mediaType ? () => setForwardingMessage(m) : undefined}
                                  onRevealed={(messageId) => pendingViewOnceRef.current.add(messageId)}
                                />
                                {m.text && !captionInMedia && (!m.viewSettings || isOwn) && (
                                  isSearchOpen && searchQuery.trim() ? (
                                    <p className="whitespace-pre-wrap">{highlightText(m.text, searchQuery.trim())}</p>
                                  ) : (
                                    <MentionText text={m.text} />
                                  )
                                )}
                                {inlineMeta && (
                                  // Reserves room on the last line for the time/ticks drawn at the bottom right.
                                  <span aria-hidden className="invisible inline-flex select-none items-center gap-1 pl-2 text-[10px]">
                                    {formatExactTime(m.createdAt)}
                                    {m.isEdited && <span>(edited)</span>}
                                    {m.expiresAt && !m.isKept && <span className="w-2.5" />}
                                    {isOwn && <span className="w-4" />}
                                    {selected?.disappearingMessages?.enabled && <span className="w-3" />}
                                  </span>
                                )}
                                {/* Beta feedback: "Links should be clickable, show the preview
                                    and should be formatted to be shorter." Clickable+shortened is
                                    MentionText's own job above; this is the preview itself. */}
                                {m.text && !captionInMedia && (!m.viewSettings || isOwn) && extractFirstUrl(m.text) && (
                                  <LinkPreviewCard url={extractFirstUrl(m.text)!} className="mt-1.5" />
                                )}
                                <span
                                  data-testid="dm-meta"
                                  className={
                                    inlineMeta || voiceMeta
                                      ? `pointer-events-auto absolute right-3 flex items-center gap-1 text-[10px] leading-none ${voiceMeta ? "bottom-[9px]" : "bottom-[6px]"}`
                                      : overlayMeta
                                        ? "absolute bottom-2 right-2 z-10 flex items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-[10px] text-white backdrop-blur-sm"
                                        : `flex items-center justify-end gap-1 text-[10px] ${isVisualMedia ? "px-3 pb-1.5 pt-0.5" : "mt-1"}`
                                  }
                                >
                                  {/* Beta feedback bug: "Show exact time stamps of messages, not
                                      'about 2 minutes ago'." A day separator already labels which
                                      day each group of messages is from (see dayLabel below), so
                                      a per-message clock time is unambiguous on its own. */}
                                  <span className={metaText}>{formatExactTime(m.createdAt)}</span>
                                  {m.isEdited && <span className={metaText}>(edited)</span>}
                                  {m.expiresAt && !m.isKept && <Clock className="h-2.5 w-2.5 opacity-60" />}
                                  {/* Beta feedback: "Where's the platinum members read receipts
                                      feature?" Own messages only — you check whether THEY read
                                      yours, not the reverse. Long-press for the group "Seen by"
                                      detail — see the message menu below. */}
                                  {isOwn && !m.isSystem && (
                                    <MessageTicks
                                      message={m}
                                      isSenderPlatinum={profile?.isPlatinum === true}
                                      isOtherOnline={otherUid ? statusByUid[otherUid]?.isOnline : undefined}
                                      isGroup={isGroupThread}
                                      participants={selected?.participants}
                                      bubbleColor={bubbleColor}
                                    />
                                  )}
                                  {/* Kept-message bookmark: ONLY in chats with disappearing messages on, never anywhere
                                      else. Solid = kept (tap to unkeep); outline (on hover) = tap to keep. */}
                                  {selected?.disappearingMessages?.enabled &&
                                    (m.isKept ? (
                                      <Tooltip content="Kept — won't disappear">
                                        <button type="button" onClick={() => handleToggleKeep(m)} aria-label="Kept — won't disappear" className="ml-auto opacity-90" data-testid="kept-bookmark">
                                          <Bookmark className="h-3 w-3" fill="currentColor" />
                                        </button>
                                      </Tooltip>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleToggleKeep(m)}
                                        aria-label="Keep message"
                                        className="ml-auto opacity-0 transition-opacity group-hover:opacity-60"
                                      >
                                        <Bookmark className="h-3 w-3" />
                                      </button>
                                    ))}
                                </span>
                              </>
                            )}

                            {/* Desktop affordance for the same menu long-press opens on mobile. */}
                            {!isEditing && (
                              <button
                                type="button"
                                onClick={() => openMenu(m.id)}
                                aria-label="Message options"
                                className={`absolute top-1 hidden rounded-full p-1 opacity-0 transition-opacity hover:bg-black/10 group-hover:opacity-100 sm:block ${
                                  isOwn ? "left-1" : "right-1"
                                }`}
                              >
                                <MoreHorizontal className="h-3 w-3" />
                              </button>
                            )}
                          </div>

                          {m.reactions && m.reactions.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {m.reactions.map((r) => (
                                <button
                                  key={r.emoji}
                                  type="button"
                                  onClick={() => setReactionViewer({ emoji: r.emoji, uids: r.uids })}
                                  className={`flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] ${
                                    r.uids.includes(user.uid) ? "border-clay bg-clay/15" : "border-bg4 bg-bg3"
                                  }`}
                                >
                                  <span>{r.emoji}</span>
                                  <span className="text-muted">{r.uids.length}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {menuForId === m.id && (
                          <>
                            <div
                              className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[3px] animate-[dm-in_150ms_ease-out]"
                              onClickCapture={guardMenuClick}
                              onClick={closeMenu}
                              data-testid="menu-backdrop"
                            />
                            {/* Beta feedback bug: "When i touch the three dots on desktop view
                                on a chat, it should bring the popup directly underneath the
                                dots, not underneath the post." This menu is a sibling of the
                                dots button inside the same `relative` bubble container — anchoring
                                it at `top-full` (the BOTTOM of the whole bubble) put it far below
                                the dots on any multi-line message, since the dots button itself
                                sits pinned near the TOP of the bubble (`top-1`), not the bottom.
                                `top-7` instead sits it right under the dots button regardless of
                                how tall the message content above it is. */}
                            <div
                              onClickCapture={guardMenuClick}
                              data-testid="message-menu"
                              // Phones: a sheet from the bottom with big targets. Desktop: anchored under the dots.
                              className={`glass fixed inset-x-3 bottom-3 z-50 flex flex-col gap-0.5 rounded-3xl p-2 shadow-[0_20px_60px_rgba(0,0,0,0.6)] animate-[dm-in_180ms_ease-out] [padding-bottom:max(0.5rem,env(safe-area-inset-bottom))] sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-7 sm:w-52 sm:rounded-2xl sm:p-1.5 ${
                                isOwn ? "sm:right-0" : "sm:left-0"
                              }`}
                            >
                              <div className="flex items-center justify-around border-b border-white/10 px-1 pb-1.5">
                                {REACTION_EMOJIS.map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => handleReact(m, emoji)}
                                    className="rounded-full p-1.5 text-2xl transition-transform hover:bg-white/10 active:scale-125 sm:p-1 sm:text-lg"
                                  >
                                    {emoji}
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  onClick={() => {
                                    closeMenu();
                                    setReactionPickerFor(m);
                                  }}
                                  aria-label="More reactions"
                                  data-testid="more-reactions"
                                  className="rounded p-1 text-lg leading-none text-muted hover:bg-white/10 hover:text-text"
                                >
                                  ＋
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleReply(m)}
                                className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                              >
                                <Reply className="h-4 w-4" /> Reply
                              </button>
                              {canPin && !m.isSystem && !m.viewSettings?.mode && (
                                <button
                                  type="button"
                                  onClick={() => handleTogglePin(m)}
                                  data-testid="pin-message"
                                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                                >
                                  {pinnedIds.has(m.id) ? (
                                    <>
                                      <PinOff className="h-4 w-4" /> Unpin
                                    </>
                                  ) : (
                                    <>
                                      <Pin className="h-4 w-4" /> Pin
                                    </>
                                  )}
                                </button>
                              )}
                              {!m.isSystem && !m.viewSettings?.mode && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    closeMenu();
                                    setForwardingMessage(m);
                                  }}
                                  data-testid="forward-message"
                                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                                >
                                  <Forward className="h-4 w-4" /> Forward
                                </button>
                              )}
                              {!m.viewSettings?.mode && <button
                                type="button"
                                onClick={() => handleCopy(m)}
                                className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                              >
                                <Copy className="h-4 w-4" /> Copy
                              </button>}
                              {/* Download — media only, always the plain original (never watermarked).
                                  Never offered for view-controlled messages (view-once, timed,
                                  multi-view, daily): that content is meant to disappear, not be saved. */}
                              {!m.viewSettings?.mode &&
                                (m.mediaType === "image" || m.mediaType === "video" || m.mediaType === "voice" || m.mediaType === "file" || m.mediaType === "gif") &&
                                (m.mediaUrl || (m.mediaUrls?.length ?? 0) > 0) && (
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadMessage(m)}
                                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                                  >
                                    <Download className="h-4 w-4" /> Download
                                  </button>
                                )}
                              {/* Keep Message — ONLY in conversations with disappearing messages on. */}
                              {selected?.disappearingMessages?.enabled && !m.isSystem && !m.viewSettings?.mode && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleKeep(m)}
                                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                                >
                                  {m.keptBy?.includes(user.uid) ? (
                                    <>
                                      <Bookmark className="h-4 w-4" fill="currentColor" /> Unkeep Message
                                    </>
                                  ) : (
                                    <>
                                      <Bookmark className="h-4 w-4" /> Keep Message
                                    </>
                                  )}
                                </button>
                              )}
                              {/* Beta feedback: "'Seen by' detail in group chats... Only visible
                                  to the message sender." */}
                              {isGroupThread && isOwn && !m.isSystem && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    closeMenu();
                                    setSeenByFor(m);
                                  }}
                                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                                >
                                  <Eye className="h-4 w-4" /> Seen by
                                </button>
                              )}
                              {/* PART 6 — sticker packs: "Long press on received sticker →
                                  'Save Sticker' option." */}
                              {m.mediaType === "sticker" && m.mediaUrl && (
                                <button
                                  type="button"
                                  onClick={() => handleSaveSticker(m.mediaUrl!)}
                                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                                >
                                  <Star className="h-4 w-4" /> Save Sticker
                                </button>
                              )}
                              {isOwn && (
                                <button
                                  type="button"
                                  onClick={() => startEdit(m)}
                                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-text hover:bg-bg4"
                                >
                                  <Pencil className="h-4 w-4" /> Edit
                                </button>
                              )}
                              {(isOwn || isGroupAdmin) && (
                                <button
                                  type="button"
                                  onClick={() => handleDelete(m.id, true)}
                                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-clay2 hover:bg-bg4"
                                >
                                  <Trash2 className="h-4 w-4" /> Delete for everyone
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDelete(m.id, false)}
                                className="flex items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-clay2 hover:bg-bg4"
                              >
                                <Trash2 className="h-4 w-4" /> Delete for me
                              </button>
                            </div>
                          </>
                        )}
                      </SwipeToReply>
                    );
                  })}
                  {pendingSends
                    .filter((p) => p.conversationId === selectedId)
                    .map((p) => (
                      <PendingBubble key={p.id} send={p} />
                    ))}
                  {typingUids.length > 0 && (
                    <div className="flex justify-start">
                      <div className="flex items-center gap-1 rounded-tr-2xl rounded-br-2xl rounded-tl-sm bg-bg3 px-4 py-3">
                        {[0, 1, 2].map((i) => (
                          <span
                            key={i}
                            className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted"
                            style={{ animationDelay: `${i * 150}ms` }}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <VoiceNowPlaying
                labelFor={(id) => {
                  const vm = messages.find((x) => x.id === id);
                  return vm ? `${vm.senderId === user.uid ? "You" : senderNameOf(vm)} · voice message` : null;
                }}
                onJump={scrollToMessage}
              />
              {(showJump || unseenBelow > 0) && (
                <button
                  type="button"
                  onClick={jumpToLatest}
                  data-menu-action="dm-latest"
                  aria-label={unseenBelow > 0 ? `${unseenBelow} new messages, jump to latest` : "Jump to latest"}
                  data-testid="jump-to-latest"
                  className="absolute bottom-3 right-3 z-30 flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-bg2/90 text-text shadow-[0_8px_24px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-transform animate-[dm-in_200ms_ease-out] active:scale-90"
                >
                  <ChevronDown className="h-5 w-5" />
                  {unseenBelow > 0 && (
                    <span className="absolute -top-1.5 -right-1 min-w-5 rounded-full bg-clay px-1.5 py-0.5 text-center font-syne text-[10px] font-bold text-ivory">
                      {unseenBelow > 99 ? "99+" : unseenBelow}
                    </span>
                  )}
                </button>
              )}
            </div>

              {conversationBlocked ? (
                <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-bg4 p-4 font-noto text-sm text-muted">
                  <ShieldOff className="h-4 w-4" />
                  {blockedByMe ? "You've blocked this user." : "You can't message this person."}
                  {blockedByMe && otherUid && (
                    <BlockButton
                      targetUid={otherUid}
                      targetLabel={otherName}
                      onUnblocked={() =>
                        setBlockedUids((s) => {
                          const next = new Set(s);
                          next.delete(otherUid);
                          return next;
                        })
                      }
                    />
                  )}
                </div>
              ) : (
                <div className="relative min-w-0 shrink-0 border-t border-gold/20 bg-gradient-to-r from-bg2/95 to-bg/95 shadow-[0_-8px_30px_rgba(0,0,0,.2)] backdrop-blur-xl">
                  {mentionQuery !== null && selectedGroup && (
                    <div className="absolute bottom-full left-3 z-10 mb-1 w-56 overflow-hidden rounded-xl border border-bg4 bg-bg2 shadow-lg">
                      {/* Beta feedback: "add an @all to tag everyone in a gc" */}
                      {"all".includes(mentionQuery.toLowerCase()) && (
                        <button
                          type="button"
                          onClick={() => insertMention("all")}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-bg3"
                        >
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-clay text-ivory">
                            <Users className="h-3.5 w-3.5" />
                          </span>
                          <span className="truncate font-noto text-sm font-semibold text-text">{tChat("all")}</span>
                        </button>
                      )}
                      {/* Beta feedback bug: "Past group members show up in the @". `participantNames` is deliberately
                          kept for people who left or were removed (their old messages still need a name above them),
                          so it can't be the list of who can be mentioned — that is `participants`, the CURRENT members. */}
                      {Object.entries(selectedGroup.participantNames ?? {})
                        .filter(
                          ([uid, name]) =>
                            selectedGroup.participants.includes(uid) &&
                            uid !== user.uid &&
                            name.toLowerCase().includes(mentionQuery.toLowerCase())
                        )
                        .slice(0, 6)
                        .map(([uid, name]) => (
                          <button
                            key={uid}
                            type="button"
                            onClick={() => insertMention(name)}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-bg3"
                          >
                            <Avatar uid={uid} photoURL={selectedGroup.participantPhotos?.[uid]} displayName={name} size={24} />
                            <span className="truncate font-noto text-sm text-text">{name}</span>
                          </button>
                        ))}
                    </div>
                  )}
                  {replyingTo && (
                    <div data-testid="reply-preview" className="flex items-center gap-2 border-b border-bg4 bg-bg3/80 px-3 py-2 animate-[dm-in_160ms_ease-out]">
                      <Reply className="h-3.5 w-3.5 shrink-0 text-gold2" />
                      <div className="min-w-0 flex-1 rounded-lg border-l-[3px] border-clay bg-black/15 py-1 pl-2.5 pr-2">
                        <p className="font-noto text-xs font-semibold text-clay2">{replyingTo.senderName}</p>
                        <p className="truncate font-noto text-xs text-muted">{replyingTo.preview}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyingTo(null)}
                        aria-label="Cancel reply"
                        className="shrink-0 text-muted hover:text-text"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                {emojiOpen && (
                  <div className="border-t border-bg4 bg-bg2 p-2">
                    <div className="mx-auto mb-2 flex max-w-lg items-center justify-between"><span className="font-syne text-xs font-semibold text-text">Emojis · Search, categories and skin tones</span><button type="button" aria-label="Close emoji picker" onClick={() => setEmojiOpen(false)} className="rounded-lg px-2 py-1 text-xs text-muted hover:bg-bg4">Done</button></div>
                    <EmojiPicker className="mx-auto max-w-lg sm:h-96"
                      onPick={(emoji) => {
                        const input = textareaRef.current;
                        const insertion = input?.selectionStart ?? text.length;
                        const selectionEnd = input?.selectionEnd ?? insertion;
                        setText((t) => {
                          const next = t.slice(0, insertion) + emoji + t.slice(selectionEnd);
                          if (selectedId) conversationDraftsRef.current.set(selectedId, next);
                          return next;
                        });
                        // Match handleTextareaInput's auto-grow so the textarea doesn't stay a
                        // stale height after an emoji-only insert (which skips that handler,
                        // since it's triggered by a button click, not a real input event).
                        requestAnimationFrame(() => {
                          const el = textareaRef.current;
                          if (!el) return;
                          const position = insertion + emoji.length;
                          el.focus();
                          el.setSelectionRange(position, position);
                          el.style.height = "auto";
                          el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
                        });
                      }}
                    />
                  </div>
                )}
                <AttachmentTray
                  open={attachmentTrayOpen}
                  onClose={() => setAttachmentTrayOpen(false)}
                  onCamera={() => setCameraOpen(true)}
                  onPhotoVideo={() => photoVideoInputRef.current?.click()}
                  onFile={() => anyFileInputRef.current?.click()}
                  onShareManga={() => setSharePickerMode("manga")}
                  onSharePost={() => setSharePickerMode("post")}
                  onGif={() => setGifPickerOpen(true)}
                  onSticker={() => setStickerPickerOpen(true)}
                  onGift={!isGroupThread && otherUid && otherCanEarn ? () => setGiftOpen(true) : undefined}
                />
                <input ref={photoVideoInputRef} type="file" accept="image/*,video/*" multiple onChange={handlePhotoVideoPicked} className="hidden" />
                <input ref={anyFileInputRef} type="file" onChange={handleAnyFilePicked} className="hidden" />
                {voice.cancelledFlash && (
                  <p className="px-4 pb-0.5 text-center font-noto text-xs text-muted" role="status">
                    Recording cancelled
                  </p>
                )}
                <div
                  className="flex min-w-0 items-end gap-1.5 px-2 py-2 sm:gap-2 sm:px-3"
                  style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
                >
                  {voice.state === "starting" ? (
                    <div className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl bg-bg3 px-3 text-sm text-muted" role="status" aria-live="polite">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-gold" />
                      Connecting microphone…
                      <button type="button" onClick={voice.cancelRecording} className="ml-auto text-xs text-clay2" aria-label="Cancel microphone startup">Cancel</button>
                    </div>
                  ) : voice.state === "recording" ? (
                    <VoiceRecordingBar
                      seconds={voice.seconds}
                      maxSeconds={voice.maxSeconds}
                      levels={voice.levels}
                      swipeDx={voice.swipeDx}
                      onStop={voice.stopToPreview}
                      onCancel={voice.cancelRecording}
                      onBarPointerDown={voice.beginBarSwipe}
                      paused={voice.paused}
                      onTogglePause={voice.togglePause}
                      noiseCancelled={voice.noiseCancelled}
                    />
                  ) : voice.state === "preview" && voice.draft ? (
                    <VoicePreviewBar draft={voice.draft} onCancel={voice.discardDraft} onSend={voice.sendDraft} />
                  ) : (
                    <>
                      {/* [Attach] [Input] [Emoji] [Mic — or Send once there's text]. Exactly one of mic/send
                          is ever shown. */}
                      <button
                        type="button"
                        onClick={() => setAttachmentTrayOpen((o) => !o)}
                        className="btn-ghost shrink-0 rounded-xl px-2 py-2.5 transition-transform hover:scale-105 sm:px-2.5"
                        aria-label="Add attachment"
                        data-menu-action="dm-attach"
                      >
                        <Paperclip className="h-4 w-4" />
                      </button>
                      <textarea
                        ref={textareaRef}
                        value={text}
                        onChange={handleTextareaInput}
                        onKeyDown={handleKeyDown}
                        rows={1}
                        disabled={isSuspended(profile)}
                        placeholder={isSuspended(profile) ? suspensionMessage(profile) : "Type a message..."}
                        className="input-base min-w-0 flex-1 resize-none overflow-y-auto rounded-2xl border-gold/20 bg-bg/80 text-[16px] shadow-inner focus:border-gold/50 disabled:cursor-not-allowed disabled:opacity-60"
                        style={{ maxHeight: MAX_TEXTAREA_HEIGHT }}
                      />
                      <button
                        type="button"
                        onClick={() => setEmojiOpen((o) => !o)}
                        className="btn-ghost shrink-0 rounded-xl px-2 py-2.5 transition-transform hover:scale-105 sm:px-2.5"
                        aria-label="Add emoji"
                      >
                        <Smile className="h-4 w-4" />
                      </button>
                      {text.trim() ? (
                        <button
                          type="button"
                          onClick={handleSend}
                          disabled={sending}
                          className="btn-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full p-0"
                          aria-label="Send message"
                        >
                          <Send className="h-4 w-4" />
                        </button>
                      ) : (
                        <VoiceMicButton onPointerDown={voice.startRecording} />
                      )}
                    </>
                  )}
                </div>
                </div>
              )}
            </>
          )}

          {selected?.disappearingMessages?.enabled && (
            <KeptMessagesPanel
              open={keptPanelOpen}
              onClose={() => setKeptPanelOpen(false)}
              messages={messages}
              currentUid={user.uid}
              nameFor={(id) => (id === user.uid ? "You" : isGroupThread ? (selected?.participantNames?.[id] ?? "Someone") : displayName)}
              onUnkeep={handleToggleKeep}
            />
          )}
          <MediaPreviewModal files={previewFiles} kind={previewKind} onCancel={() => setPreviewFiles(null)} onSend={handlePreviewSend} />
          <InAppCamera open={cameraOpen} onClose={() => setCameraOpen(false)} onCapture={handleCameraCapture} />
          <GifPicker open={gifPickerOpen} onClose={() => setGifPickerOpen(false)} onSelect={handleGifSelected} />
          <StickerPicker open={stickerPickerOpen} onClose={() => setStickerPickerOpen(false)} onSelect={handleStickerSelected} />
          {selected && !isGroupThread && otherUid && (
            <GiftSheet
              open={giftOpen}
              onClose={() => setGiftOpen(false)}
              recipient={{ uid: otherUid, name: otherName, photoURL: selected.participantPhotos?.[otherUid] }}
              context={{ type: "dm", conversationId: selected.id }}
            />
          )}
          {user && (
            <ForwardMessageModal
              open={!!forwardingMessage}
              onClose={() => setForwardingMessage(null)}
              message={forwardingMessage}
              conversations={conversations}
              currentUid={user.uid}
            />
          )}
          {sharePickerMode && (
            <SharePickerModal
              open
              mode={sharePickerMode}
              onClose={() => setSharePickerMode(null)}
              onSelect={handleShareSelected}
            />
          )}
        </div>
      </div>

      <Modal open={reactionPickerFor !== null} onClose={() => setReactionPickerFor(null)} title="React with any emoji">
        <EmojiPicker
          onPick={(emoji) => {
            const target = reactionPickerFor;
            setReactionPickerFor(null);
            if (target) void handleReact(target, emoji);
          }}
        />
      </Modal>

      <Modal open={reactionViewer !== null} onClose={() => setReactionViewer(null)} title={reactionViewer ? `Reacted ${reactionViewer.emoji}` : ""}>
        <div className="flex flex-col gap-2">
          {reactionViewer?.uids.map((uid) => {
            // Beta feedback: "Reactions on groups doesn't show who reacted" — every non-self
            // reactor fell back to the single fixed `otherName`/`otherPhoto` (correct for a 1:1,
            // where there's only ever one other participant), so in a group every reactor besides
            // "You" rendered as the same wrong person. Group threads resolve each uid against the
            // conversation's own denormalized roster instead, same lookup already used for
            // message sender names/avatars elsewhere in this file.
            const isMe = uid === user.uid;
            const name = isMe
              ? "You"
              : isGroupThread
                ? (user && selected?.nicknames?.[user.uid]?.[uid]) ?? selected?.participantNames?.[uid] ?? "Reader"
                : otherName;
            const photo = isMe
              ? profile?.photoURL ?? user.photoURL ?? undefined
              : isGroupThread
                ? selected?.participantPhotos?.[uid]
                : otherPhoto;
            return (
              <div key={uid} className="flex items-center gap-3">
                <Avatar uid={uid} photoURL={photo} displayName={name} size={32} />
                <span className="font-noto text-sm text-text">{name}</span>
              </div>
            );
          })}
        </div>
      </Modal>

      {/* Beta feedback: "'Seen by' detail in group chats... Shows list of group members who have
          seen it with their avatar and time seen. Only visible to the message sender." — reached
          only from the sender's own long-press menu (isOwn && isGroupThread), so that's already
          enforced by who can ever open it. */}
      <Modal open={seenByFor !== null} onClose={() => setSeenByFor(null)} title="Seen by">
        <div className="flex flex-col gap-2">
          {(seenByFor?.seenBy ?? []).filter((s) => s.uid !== seenByFor?.senderId).length === 0 ? (
            <p className="py-4 text-center font-noto text-sm text-muted">Nobody&apos;s seen this yet.</p>
          ) : (
            (seenByFor?.seenBy ?? [])
              .filter((s) => s.uid !== seenByFor?.senderId)
              .map((s) => {
                const name = (user && selected?.nicknames?.[user.uid]?.[s.uid]) ?? selected?.participantNames?.[s.uid] ?? "Reader";
                const photo = selected?.participantPhotos?.[s.uid];
                return (
                  <div key={s.uid} className="flex items-center gap-3">
                    <Avatar uid={s.uid} photoURL={photo} displayName={name} size={32} />
                    <span className="flex-1 font-noto text-sm text-text">{name}</span>
                    <span className="font-noto text-xs text-muted">{formatExactTime(s.seenAt)}</span>
                  </div>
                );
              })
          )}
        </div>
      </Modal>

      <Modal
        open={composeOpen}
        onClose={closeComposeModal}
        title={creatingGroup ? "Create group" : "New message"}
      >
        {creatingGroup ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <label className="relative shrink-0 cursor-pointer">
                {groupPhotoPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img loading="lazy" src={groupPhotoPreview} alt="" className="h-14 w-14 rounded-full object-cover" />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-bg3 text-muted">
                    <ImagePlus className="h-5 w-5" />
                  </div>
                )}
                <input type="file" accept="image/*" onChange={handleGroupPhotoSelect} className="hidden" />
              </label>
              <input
                autoFocus
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder={ui("Group name")}
                className="input-base flex-1"
              />
            </div>

            {groupMemberProfiles.size > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {Array.from(groupMemberProfiles.values()).map((u) => (
                  <span
                    key={u.uid}
                    className="flex items-center gap-1.5 rounded-full bg-bg3 py-1 pl-1 pr-2 font-noto text-xs text-text"
                  >
                    <Avatar uid={u.uid} photoURL={u.photoURL} displayName={u.displayName} size={20} />
                    {u.displayName}
                    <button type="button" onClick={() => toggleGroupMember(u)} aria-label={`Remove ${u.displayName}`}>
                      <X className="h-3 w-3 text-muted" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                value={composeQuery}
                onChange={(e) => setComposeQuery(e.target.value)}
                placeholder={ui("Add members...")}
                className="input-base w-full pl-9"
              />
            </div>
            <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
              {composeSearching ? (
                [0, 1].map((i) => <Skeleton key={i} className="h-12 w-full rounded-xl" />)
              ) : (
                composeResults.map((u) => {
                  const picked = groupMemberUids.has(u.uid);
                  return (
                    <button
                      key={u.uid}
                      type="button"
                      onClick={() => toggleGroupMember(u)}
                      className="flex items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-bg3"
                    >
                      <Avatar uid={u.uid} photoURL={u.photoURL} displayName={u.displayName} size={40} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-syne text-sm font-semibold text-text">{u.displayName}</span>
                        {u.handle && <span className="block truncate font-noto text-xs text-muted">@{u.handle}</span>}
                      </span>
                      {picked && <Check className="h-4 w-4 shrink-0 text-clay" />}
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCreatingGroup(false)} className="btn-ghost">
                Back
              </button>
              <button
                type="button"
                onClick={handleCreateGroup}
                disabled={!groupName.trim() || groupMemberUids.size === 0 || creatingGroupSubmitting}
                className="btn-primary"
              >
                {creatingGroupSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setCreatingGroup(true)}
              className="mb-3 flex w-full items-center gap-3 rounded-xl border border-bg4 px-3 py-2.5 text-left transition-colors hover:bg-bg3"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-clay/15 text-clay2">
                <Users className="h-4 w-4" />
              </span>
              <span className="font-syne text-sm font-semibold text-text">Create Group</span>
            </button>

            <div className="relative mb-4">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                autoFocus
                value={composeQuery}
                onChange={(e) => setComposeQuery(e.target.value)}
                placeholder="Search by name or @handle..."
                className="input-base w-full pl-9"
              />
            </div>
            <div className="flex flex-col gap-2">
              {composeSearching ? (
                [0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full rounded-xl" />)
              ) : !composeQuery.trim() ? (
                <p className="py-6 text-center font-noto text-sm text-muted">Search for someone to start a conversation.</p>
              ) : composeResults.length === 0 ? (
                <p className="py-6 text-center font-noto text-sm text-muted">No one found.</p>
              ) : (
                composeResults.map((u) => (
                  <button
                    key={u.uid}
                    type="button"
                    onClick={() => handleStartConversation(u.uid)}
                    disabled={composeStartingUid !== null}
                    className="flex items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-bg3 disabled:opacity-60"
                  >
                    <Avatar uid={u.uid} photoURL={u.photoURL} displayName={u.displayName} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-syne text-sm font-semibold text-text">{u.displayName}</span>
                      {u.handle && <span className="block truncate font-noto text-xs text-muted">@{u.handle}</span>}
                    </span>
                    {composeStartingUid === u.uid && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted" />}
                  </button>
                ))
              )}
            </div>
          </>
        )}
      </Modal>

      {/* Group voice calls: a group with more than six members can't all be on a mesh call, so the
          caller picks up to five people to ring. */}
      <Modal open={callPickerOpen && !!selectedGroup} onClose={() => setCallPickerOpen(false)} title="Who do you want to call?">
        <p className="mb-3 font-noto text-xs text-muted">
          Group calls fit {GROUP_CALL_MAX} people including you. Pick up to {GROUP_CALL_MAX - 1}.
        </p>
        <div className="flex max-h-72 flex-col gap-1 overflow-y-auto">
          {selectedGroup?.participants
            .filter((uid) => uid !== user?.uid)
            .map((uid) => {
              const picked = callPicked.has(uid);
              const name = selectedGroup.participantNames?.[uid] ?? "Member";
              const full = !picked && callPicked.size >= GROUP_CALL_MAX - 1;
              return (
                <button
                  key={uid}
                  type="button"
                  disabled={full}
                  onClick={() =>
                    setCallPicked((prev) => {
                      const next = new Set(prev);
                      if (next.has(uid)) next.delete(uid);
                      else next.add(uid);
                      return next;
                    })
                  }
                  className="flex items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-bg4 disabled:opacity-40"
                >
                  <Avatar uid={uid} photoURL={selectedGroup.participantPhotos?.[uid]} displayName={name} size={32} />
                  <span className="min-w-0 flex-1 truncate font-noto text-sm text-text">{name}</span>
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                      picked ? "border-green-500 bg-green-500 text-ivory" : "border-bg4"
                    }`}
                  >
                    {picked && <Check className="h-3 w-3" />}
                  </span>
                </button>
              );
            })}
        </div>
        <button
          type="button"
          disabled={callPicked.size === 0 || callBusy}
          onClick={() => {
            if (!selectedGroup || !groupCallUser) return;
            setCallPickerOpen(false);
            runGroupCall(() => useGroupCall.getState().start(selectedGroup, groupCallUser, Array.from(callPicked)));
          }}
          className="btn-primary mt-4 w-full disabled:opacity-50"
        >
          Call {callPicked.size > 0 ? `${callPicked.size} ${callPicked.size === 1 ? "person" : "people"}` : ""}
        </button>
      </Modal>

      {selectedGroup && (
        <GroupInfoPanel
          open={groupInfoOpen}
          onClose={() => setGroupInfoOpen(false)}
          conversation={selectedGroup}
          participantProfiles={participantProfiles}
          onInsertAllMention={() => {
            insertMention("all");
            setGroupInfoOpen(false);
          }}
        />
      )}

      {/* DM Feature Overhaul (Part F). */}
      {selected && (
        <DMSettingsPanel
          open={dmSettingsOpen}
          onClose={() => setDmSettingsOpen(false)}
          conversation={selected}
          otherUid={isGroupThread ? undefined : otherUid}
          otherName={isGroupThread ? undefined : otherName}
          onDeleteConversation={() => {
            setDmSettingsOpen(false);
            if (selectedId) handleHideConversation(selectedId);
          }}
        />
      )}

      {/* Beta feedback: "Add the same pattern for direct messages" — the 1:1 equivalent of
          GroupInfoPanel, reached from the chevron in a 1:1 thread's own header. */}
      {selected && !isGroupThread && otherUid && (
        <ContactInfoPanel
          open={contactInfoOpen}
          onClose={() => setContactInfoOpen(false)}
          conversation={selected}
          otherUid={otherUid}
          otherProfile={otherProfile}
          onDeleteConversation={() => {
            setContactInfoOpen(false);
            handleHideConversation(selected.id);
          }}
          onBlocked={() => setBlockedUids((s) => new Set(s).add(otherUid))}
          onUnblocked={() =>
            setBlockedUids((s) => {
              const next = new Set(s);
              next.delete(otherUid);
              return next;
            })
          }
        />
      )}
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  Bell,
  BellOff,
  BookOpen,
  Bug,
  Copy,
  Crown,
  Download,
  Eye,
  Gift,
  KeyRound,
  Loader2,
  Lock,
  Megaphone,
  MessageCircle,
  Palette,
  ShieldAlert,
  ShieldOff,
  Smartphone,
  Sparkles,
  UserX,
} from "lucide-react";
import { Modal, Select, Skeleton, Toggle } from "@/components/ui";
import FeedbackModal, { BETA_FEEDBACK_CUTOFF } from "@/components/feedback/FeedbackModal";
import { SpotifyGlyph } from "@/components/spotify/NowPlayingCard";
import { replayOnboarding } from "@/lib/onboarding";
import VerificationApplicationSection from "./VerificationApplicationSection";
import BubbleStylePicker from "@/components/messages/BubbleStylePicker";
import ChatColorPicker from "@/components/messages/ChatColorPicker";
import { useAuth } from "@/hooks/useAuth";
import { deleteMyAccount, friendlyError, hasPasswordProvider, resetPassword } from "@/lib/auth";
import { subscribeToBlockedUsers, unblockUser } from "@/lib/blocking";
import { getHistory, getUserProfile, updateUserPrefs } from "@/lib/firestore";
import { ensureReferralCode, referralLink } from "@/lib/referrals";
import { getMyBugReports } from "@/lib/admin";
import { LANGUAGE_OPTIONS, setStoredLocale, type AppLocale } from "@/lib/i18n";
import { useLocale, useTranslations } from "next-intl";
import { useUiText } from "@/lib/uiCopy";
import {
  getNotificationPermissionStatus,
  requestNotificationPermission,
  type NotificationPermissionStatus,
} from "@/lib/fcm";
import { connectSpotify, disconnectSpotify, getSpotifyDisplayName } from "@/lib/spotify";
import { normalizeSpotifyJamInvite } from "@/lib/spotifyJam";
import { formatTime, initials, stringToColor } from "@/lib/utils";
import type {
  BugReport,
  NotificationCategoryPreferences,
  ReaderTheme,
  ReadingPreferences,
  UserProfile,
} from "@/types";
import { PLATINUM_READER_THEMES } from "@/types";
import { remixAllowed } from "@/lib/remixPolicy";

// Missing Features sprint, Part 18 — same range SignupForm's year-of-birth dropdown offers.
const SETTINGS_CURRENT_YEAR = new Date().getFullYear();
const SETTINGS_BIRTH_YEARS = Array.from({ length: 100 }, (_, i) => SETTINGS_CURRENT_YEAR - 13 - i);

const THEME_OPTIONS: { label: string; value: ReaderTheme }[] = [
  { label: "Dark", value: "dark" },
  { label: "Sepia", value: "sepia" },
  { label: "Midnight 💎", value: "midnight" },
  { label: "Sakura 💎", value: "sakura" },
  { label: "Matrix 💎", value: "matrix" },
];

const INACTIVITY_OPTIONS: { label: string; value: string }[] = [
  { label: "1 month", value: "1" },
  { label: "3 months", value: "3" },
  { label: "6 months (default)", value: "6" },
  { label: "8 months", value: "8" },
  { label: "12 months", value: "12" },
  { label: "Never", value: "never" },
];

const DEFAULT_PREFS: ReadingPreferences = {
  mode: "scroll",
  theme: "dark",
  autoload: true,
  showProgressBar: true,
};

/** blockUser() writes `blockedAt` via serverTimestamp(), so a freshly-read doc holds a real
 * Firestore Timestamp (with a `.toDate()` method) rather than the ISO string every other
 * "*At" field in this app uses — handle both shapes rather than assuming one. */
function formatBlockedDate(value: unknown): string {
  if (!value) return "recently";
  const date =
    typeof value === "object" && value !== null && "toDate" in value
      ? (value as { toDate: () => Date }).toDate()
      : new Date(value as string);
  return Number.isNaN(date.getTime()) ? "recently" : date.toLocaleDateString();
}

/** Account / Spotify / Reading Preferences / Notifications / Account & Privacy / Danger Zone —
 * all read from and write to Firestore. */
export default function SettingsTab() {
  const { user, profile } = useAuth();
  const ui = useUiText();
  const router = useRouter();
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [updateAgeOpen, setUpdateAgeOpen] = useState(false);
  const [newBirthYear, setNewBirthYear] = useState("");
  const [savingAge, setSavingAge] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [spotifyName, setSpotifyName] = useState<string | null>(null);
  const [spotifyBusy, setSpotifyBusy] = useState(false);
  const [jamDraft, setJamDraft] = useState("");
  const [jamSaving, setJamSaving] = useState(false);
  const [savingInactivity, setSavingInactivity] = useState(false);
  // Profile is null when the blocked account has since been deleted (deleteMyAccount() removes
  // the users/{uid} doc but not other people's block records against it) — found live during
  // testing that filtering those out entirely made the block silently vanish from this list with
  // no way to confirm or clean it up, so a null profile renders a "Deleted user" fallback row
  // instead of being dropped.
  const [blockedUsers, setBlockedUsers] = useState<
    { uid: string; profile: UserProfile | null; blockedAt?: unknown }[]
  >([]);
  const [blockedLoading, setBlockedLoading] = useState(true);
  const [unblockingUid, setUnblockingUid] = useState<string | null>(null);
  const [taglineDraft, setTaglineDraft] = useState("");
  const [savingTagline, setSavingTagline] = useState(false);
  const [reminderDraft, setReminderDraft] = useState("");
  const [savingReminder, setSavingReminder] = useState(false);
  // DM Feature Overhaul (Part G).
  const [bubbleStylePickerOpen, setBubbleStylePickerOpen] = useState(false);
  const [bubbleColorPickerOpen, setBubbleColorPickerOpen] = useState(false);
  // Beta feedback: "Add feedback via profile settings and shake-to-report."
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [shakeEnabled, setShakeEnabled] = useState(false);

  const prefs = profile?.preferences ?? DEFAULT_PREFS;
  const notifPrefs: NotificationCategoryPreferences = profile?.notificationPreferences ?? {};
  const isPlatinum = profile?.isPlatinum === true;
  const tLanguage = useTranslations("settings");
  const activeLocale = useLocale();
  const [myBugReports, setMyBugReports] = useState<BugReport[]>([]);
  const [pushStatus, setPushStatus] = useState<NotificationPermissionStatus>("default");
  const [requestingPush, setRequestingPush] = useState(false);

  useEffect(() => {
    if (!user) return;
    getMyBugReports(user.uid)
      .then(setMyBugReports)
      .catch(() => setMyBugReports([]));
  }, [user]);

  useEffect(() => {
    setPushStatus(getNotificationPermissionStatus());
  }, []);

  useEffect(() => {
    if (!user || !profile?.spotifyConnected) {
      setSpotifyName(null);
      return;
    }
    getSpotifyDisplayName(user.uid).then(setSpotifyName);
  }, [user, profile?.spotifyConnected]);

  useEffect(() => {
    setJamDraft(profile?.spotifyJamInviteUrl ?? "");
  }, [profile?.spotifyJamInviteUrl]);

  useEffect(() => {
    setTaglineDraft(profile?.platinumTagline ?? "");
    setReminderDraft(profile?.reminderTime ?? "");
  }, [profile?.platinumTagline, profile?.reminderTime]);

  // Beta feedback: "Shake to Report" toggle — localStorage is the immediate source of truth (same
  // one ShakeReporter itself reads); this account's own Firestore doc is only consulted as a
  // fallback, matching ShakeReporter's own layering, for a browser where localStorage was cleared.
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("ileotaku-shake-feedback");
    } catch {
      // Inaccessible localStorage — fall through to the Firestore value below.
    }
    setShakeEnabled(saved !== null ? saved === "true" : profile?.shakeReportEnabled === true);
  }, [profile?.shakeReportEnabled]);

  // Real-time: unblocking (from this list, a profile page, or a DM header) removes the row
  // immediately without a manual refetch. Each blocked uid's profile is fetched once per id
  // change (not itself real-time — a blocked account's display name changing mid-session isn't
  // worth a second listener per row).
  useEffect(() => {
    if (!user) {
      setBlockedUsers([]);
      setBlockedLoading(false);
      return;
    }
    setBlockedLoading(true);
    const unsub = subscribeToBlockedUsers(user.uid, (records) => {
      Promise.all(
        records.map(async (r) => ({
          uid: r.targetUid,
          blockedAt: r.blockedAt,
          profile: await getUserProfile(r.targetUid),
        }))
      ).then((entries) => {
        setBlockedUsers(entries);
        setBlockedLoading(false);
      });
    });
    return unsub;
  }, [user]);

  async function handleEnablePush() {
    if (!user) return;
    setRequestingPush(true);
    try {
      const status = await requestNotificationPermission(user.uid);
      setPushStatus(status);
      if (status === "granted") toast.success("Push notifications enabled!");
      else if (status === "denied") toast.error("Notifications were blocked.");
    } catch {
      toast.error("Couldn't enable push notifications. Please try again.");
    } finally {
      setRequestingPush(false);
    }
  }

  async function refreshProfile() {
    if (!user) return;
    const fresh = await getUserProfile(user.uid);
    useAuth.getState().setProfile(fresh);
  }

  async function updatePrefs(next: Partial<ReadingPreferences>) {
    if (!user) return;
    setSavingPrefs(true);
    try {
      await updateUserPrefs(user.uid, { preferences: { ...prefs, ...next } });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save your preferences.");
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleHideProfileVisits(value: boolean) {
    if (!user || !isPlatinum) return;
    try {
      await updateUserPrefs(user.uid, { hideProfileVisits: value });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save your privacy setting.");
    }
  }

  /** Beta feedback: "Creators should be able to stop people from downloading their videos, pics,
   * or posts by toggling it in profile settings." Only meaningful (and shown) for creators —
   * denormalized onto each new post at write time, see PostComposer's buildBadges(). */
  async function handleDisableDownloads(value: boolean) {
    if (!user || !profile?.isCreator) return;
    try {
      await updateUserPrefs(user.uid, { disableDownloads: value });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save your setting.");
    }
  }

  /** "Add watermark to downloads" toggle (applied at download time — see lib/videoDownload.ts). */
  async function handleVideoWatermark(value: boolean) {
    if (!user || !profile?.isCreator) return;
    try {
      await updateUserPrefs(user.uid, { creatorSettings: { ...profile.creatorSettings, videoWatermark: value } });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save your setting.");
    }
  }

  /** "Allow Duet and Stitch" (see creatorSettings.allowRemix). */
  async function handleAllowRemix(value: boolean) {
    if (!user || !profile?.isCreator) return;
    try {
      await updateUserPrefs(user.uid, { creatorSettings: { ...profile.creatorSettings, allowRemix: value } });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save your setting.");
    }
  }

  async function updateNotifPref(key: keyof NotificationCategoryPreferences, value: boolean) {
    if (!user) return;
    try {
      await updateUserPrefs(user.uid, {
        notificationPreferences: { ...notifPrefs, [key]: value },
      });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save your notification settings.");
    }
  }

  async function handlePasswordReset() {
    if (!user?.email) return;
    setSendingReset(true);
    try {
      await resetPassword(user.email);
      toast.success(`Reset link sent to ${user.email}`);
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setSendingReset(false);
    }
  }

  // Missing Features sprint, Part 18 — "Update age" for anyone who entered the wrong year (or
  // signed up before the age gate existed at all, so `birthYear`/`isAdult` are both unset).
  async function handleUpdateAge() {
    if (!user || !newBirthYear) return;
    setSavingAge(true);
    try {
      const birthYear = Number(newBirthYear);
      const isAdult = new Date().getFullYear() - birthYear >= 18;
      await updateUserPrefs(user.uid, { birthYear, isAdult });
      const fresh = await getUserProfile(user.uid);
      useAuth.getState().setProfile(fresh);
      toast.success("Age updated.");
      setUpdateAgeOpen(false);
    } catch {
      toast.error("Couldn't update your age. Please try again.");
    } finally {
      setSavingAge(false);
    }
  }

  async function handleExport() {
    if (!user || !profile) return;
    setExporting(true);
    try {
      const history = await getHistory(user.uid, 200);
      const payload = { profile, history, exportedAt: new Date().toISOString() };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "ileotaku-data-export.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Your data export has started downloading.");
    } catch {
      toast.error("Couldn't export your data. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  const [issuedReferralCode, setIssuedReferralCode] = useState("");
  useEffect(() => {
    if (!user) return;
    if (profile?.referralCode) return;
    ensureReferralCode(user.uid).then(setIssuedReferralCode).catch(() => {});
  }, [user, profile?.referralCode]);
  const code = profile?.referralCode || issuedReferralCode;
  const referralUrl = code ? referralLink(code) : "";

  async function handleCopyReferral() {
    if (!referralUrl) return;
    try {
      await navigator.clipboard.writeText(referralUrl);
      toast.success("Referral link copied!");
    } catch {
      toast.error("Couldn't copy the link — copy it manually instead.");
    }
  }

  const deleteNeedsPassword = hasPasswordProvider();

  async function handleConfirmDelete() {
    if (!user || deleteConfirmText !== "DELETE") return;
    if (deleteNeedsPassword && !deletePassword) {
      toast.error("Enter your password to confirm.");
      return;
    }
    setDeleting(true);
    try {
      // Beta feedback/error-log bug fix: reauthenticating (via deletePassword, when the account
      // has one) BEFORE any data is touched is what lets deleteMyAccount() actually finish
      // removing the Auth credential too, not just the Firestore data — see its own doc comment.
      const result = await deleteMyAccount(user.uid, deleteNeedsPassword ? deletePassword : undefined);
      setDeleteModalOpen(false);
      toast.success(
        result.authRemoved
          ? "Account deleted. We're sorry to see you go."
          : "Your data has been deleted. Sign in once more within a few minutes and delete again to fully remove your login."
      );
      router.push("/");
    } catch (err) {
      toast.error(friendlyError(err));
      setDeleting(false);
    }
  }

  async function handleConnectSpotify() {
    if (!user) return;
    connectSpotify(user.uid);
  }

  async function handleDisconnectSpotify() {
    if (!user) return;
    setSpotifyBusy(true);
    try {
      await disconnectSpotify(user.uid);
      await updateUserPrefs(user.uid, { spotifyConnected: false, spotifyJamInviteUrl: "" });
      await refreshProfile();
      setSpotifyName(null);
      toast.success("Spotify disconnected.");
    } catch {
      toast.error("Couldn't disconnect Spotify. Please try again.");
    } finally {
      setSpotifyBusy(false);
    }
  }

  async function saveJamInvite() {
    if (!user) return;
    const input = jamDraft.trim();
    const invite = input ? normalizeSpotifyJamInvite(input) : "";
    if (invite === null) {
      toast.error("Paste a genuine Spotify Jam invite link, not a track or playlist URL.");
      return;
    }
    setJamSaving(true);
    try {
      await updateUserPrefs(user.uid, { spotifyJamInviteUrl: invite });
      await refreshProfile();
      toast.success(invite ? "Jam invitation is visible on your profile." : "Jam invitation removed.");
    } catch {
      toast.error("Couldn't update your Spotify Jam link.");
    } finally {
      setJamSaving(false);
    }
  }

  async function handleShowNowPlayingToggle(v: boolean) {
    if (!user) return;
    try {
      await updateUserPrefs(user.uid, { showNowPlaying: v, ...(v ? {} : { spotifyJamInviteUrl: "" }) });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save that setting.");
    }
  }

  async function handleUnblock(targetUid: string) {
    if (!user) return;
    setUnblockingUid(targetUid);
    try {
      await unblockUser(user.uid, targetUid);
      setBlockedUsers((prev) => prev.filter((b) => b.uid !== targetUid));
      toast.success("Unblocked.");
    } catch {
      toast.error("Couldn't unblock this user.");
    } finally {
      setUnblockingUid(null);
    }
  }

  // Beta feedback: "Sync shake setting across Profile Settings" — updates localStorage (what
  // ShakeReporter itself reads on this device), dispatches 'shake-preference-changed' so the
  // already-mounted, page-wide ShakeReporter picks it up immediately with no reload, and mirrors
  // it onto this account's own profile so a different browser/device (or a cleared localStorage)
  // still knows the preference via ShakeReporter's Firestore fallback.
  async function handleShakeToggle(v: boolean) {
    setShakeEnabled(v);
    try {
      localStorage.setItem("ileotaku-shake-feedback", v ? "true" : "false");
      localStorage.setItem("ileotaku-shake-asked", "true");
    } catch {
      // Best-effort — the toggle below and the Firestore write still work regardless.
    }
    window.dispatchEvent(new CustomEvent("shake-preference-changed", { detail: { enabled: v } }));
    if (!user) return;
    try {
      await updateUserPrefs(user.uid, { shakeReportEnabled: v });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save that setting.");
    }
  }

  async function handleShowReadingActivityToggle(v: boolean) {
    if (!user) return;
    try {
      await updateUserPrefs(user.uid, { showReadingActivity: v });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save that setting.");
    }
  }

  async function handleReadingActivityVisibility(value: string) {
    if (!user || !profile?.isPlatinum) return;
    try {
      await updateUserPrefs(user.uid, {
        readingActivityVisibility: value as UserProfile["readingActivityVisibility"],
      });
      await refreshProfile();
    } catch {
      toast.error("Couldn't save that setting.");
    }
  }

  async function handleSaveTagline() {
    if (!user || !profile?.isPlatinum) return;
    setSavingTagline(true);
    try {
      await updateUserPrefs(user.uid, { platinumTagline: taglineDraft.trim().slice(0, 40) });
      await refreshProfile();
      toast.success("Tagline saved.");
    } catch {
      toast.error("Couldn't save your tagline.");
    } finally {
      setSavingTagline(false);
    }
  }

  async function saveReminderTime(value: string) {
    if (!user || !profile?.isPlatinum) return;
    setSavingReminder(true);
    try {
      await updateUserPrefs(user.uid, { reminderTime: value || undefined });
      setReminderDraft(value);
      await refreshProfile();
      toast.success(value ? `Reminder set for ${value}.` : "Reminder cleared.");
    } catch {
      toast.error("Couldn't save your reminder time.");
    } finally {
      setSavingReminder(false);
    }
  }

  async function handleInactivityChange(value: string) {
    if (!user) return;
    setSavingInactivity(true);
    try {
      const parsed = value === "never" ? "never" : (Number(value) as 1 | 3 | 6 | 8 | 12);
      await updateUserPrefs(user.uid, { inactivityDeleteAfter: parsed });
      await refreshProfile();
      toast.success("Saved.");
    } catch {
      toast.error("Couldn't save this setting.");
    } finally {
      setSavingInactivity(false);
    }
  }

  return (
    <div className="flex flex-col gap-10">
      <section>
        <h3 className="mb-4 font-syne text-sm font-semibold text-text">{ui("Account")}</h3>
        <div className="flex flex-col gap-3 rounded-2xl border border-bg4 bg-bg2 p-5">
          <div className="flex items-center justify-between">
            <span className="font-noto text-sm text-muted">{ui("Email")}</span>
            <span className="font-noto text-sm text-text">{user?.email}</span>
          </div>
          <button
            type="button"
            onClick={handlePasswordReset}
            disabled={sendingReset}
            className="btn-ghost w-fit text-sm"
          >
            {sendingReset ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            Send password reset email
          </button>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-bg4 pt-3">
            <span className="font-noto text-sm text-muted">
              Age verification{profile?.birthYear ? ` — born ${profile.birthYear}` : ""}
            </span>
            <button type="button" onClick={() => setUpdateAgeOpen(true)} className="btn-ghost w-fit text-sm">
              Update age
            </button>
          </div>
        </div>
      </section>

      <section data-tour="settings" className="rounded-2xl border border-gold/20 bg-bg2 p-5"><h3 className="font-syne text-sm font-semibold text-text">Make yourself at home</h3><p className="mt-2 text-xs text-muted">A quick tour of reading, the feed, creating, and your account.</p><button type="button" onClick={replayOnboarding} className="btn-ghost mt-3 text-xs">Replay the welcome tour</button></section>
        <VerificationApplicationSection />

      <section>
        <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <SpotifyGlyph className="h-4 w-4" /> Spotify
        </h3>
        <div className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-5">
          {!profile?.spotifyConnected ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-noto text-xs text-muted">
                Connect Spotify to search real tracks for your posts and show what you&apos;re
                listening to on your profile.
              </p>
              <button
                type="button"
                onClick={handleConnectSpotify}
                className="shrink-0 rounded-full bg-green-600 px-4 py-2 font-syne text-sm font-semibold text-ivory transition-colors hover:bg-green-500"
              >
                Connect Spotify
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-noto text-sm text-text">
                  Connected as <span className="font-semibold">{spotifyName ?? "..."}</span>
                </p>
                <button
                  type="button"
                  onClick={handleDisconnectSpotify}
                  disabled={spotifyBusy}
                  className="btn-ghost text-sm"
                >
                  {spotifyBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Disconnect
                </button>
              </div>
              <Toggle
                checked={profile?.showNowPlaying !== false}
                onChange={handleShowNowPlayingToggle}
                label="Show what I'm listening to"
              />
              <div className="rounded-2xl border border-green-500/20 bg-green-500/5 p-4">
                <label htmlFor="spotify-jam-invite" className="mb-1 block font-syne text-sm font-semibold text-text">
                  Spotify Jam invitation
                </label>
                <p className="mb-3 font-noto text-xs leading-relaxed text-muted">
                  Start a Jam in Spotify, use its Invite option to copy the link, and paste it here.
                  Anyone visiting your profile can join through Spotify. The link is only shared when
                  your listening activity is visible; ÍléOtaku cannot create or verify an active Jam.
                </p>
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                  <input
                    id="spotify-jam-invite"
                    type="url"
                    value={jamDraft}
                    onChange={(e) => setJamDraft(e.target.value)}
                    placeholder="https://spotify.link/..."
                    className="input-base min-w-0 flex-1"
                    autoComplete="off"
                    aria-label="Spotify Jam invitation URL"
                  />
                  <button type="button" onClick={saveJamInvite}
                    disabled={jamSaving || jamDraft.trim() === (profile?.spotifyJamInviteUrl ?? "")}
                    className="btn-ghost shrink-0 justify-center text-sm">
                    {jamSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save invite"}
                  </button>
                </div>
                {profile?.spotifyJamInviteUrl && (
                  <p className="mt-2 font-noto text-xs text-green-400">
                    Invite published. Clear the field and save when the Jam ends.
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      <section>
        <h3 className="mb-4 font-syne text-sm font-semibold text-text">{ui("Reading Activity")}</h3>
        <div className="flex flex-col gap-3 rounded-2xl border border-bg4 bg-bg2 p-5">
          <Toggle
            checked={profile?.showReadingActivity !== false}
            onChange={handleShowReadingActivityToggle}
            label="Share my reading activity"
          />
          <p className="font-noto text-[11px] text-muted">
            Lets friends see what I&apos;m reading in real time — shown as &quot;Reading now
            📖&quot; on your profile and in their Friend Activity feed while you have a chapter
            open.
          </p>
          {isPlatinum ? (
            <div className="border-t border-bg4 pt-3">
              <Select
                label="Reading activity visibility"
                value={profile?.readingActivityVisibility ?? "everyone"}
                onChange={(e) => handleReadingActivityVisibility(e.target.value)}
                disabled={profile?.showReadingActivity === false}
                options={[
                  { label: "Everyone", value: "everyone" },
                  { label: "Followers only", value: "followers" },
                  { label: "Nobody", value: "nobody" },
                ]}
              />
            </div>
          ) : (
            <p className="flex items-center gap-1.5 border-t border-bg4 pt-3 font-noto text-[11px] text-muted">
              <Lock className="h-3 w-3" /> &quot;Followers only&quot; visibility is a Platinum
              feature — free accounts share with everyone or not at all.
            </p>
          )}
        </div>
      </section>

      <section>
        <h3 className="mb-4 font-syne text-sm font-semibold text-text">{tLanguage("language")}</h3>
        <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <Select
            label={tLanguage("language")}
            value={activeLocale}
            onChange={async (e) => {
              const next = e.target.value as AppLocale;
              setStoredLocale(next);
              if (user) {
                await updateUserPrefs(user.uid, { language: next });
                const fresh = await getUserProfile(user.uid);
                useAuth.getState().setProfile(fresh);
              }
            }}
            options={LANGUAGE_OPTIONS}
          />
        </div>
      </section>

      <section>
        <h3 className="mb-4 font-syne text-sm font-semibold text-text">{ui("Reading Preferences")}</h3>
        <div className="grid gap-4 rounded-2xl border border-bg4 bg-bg2 p-5 sm:grid-cols-2">
          <Select
            label="Default reading mode"
            value={prefs.mode}
            onChange={(e) => updatePrefs({ mode: e.target.value as ReadingPreferences["mode"] })}
            disabled={savingPrefs}
            options={[
              { label: "Scroll", value: "scroll" },
              { label: "Paged", value: "paged" },
            ]}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="reader-theme" className="font-syne text-xs font-semibold text-muted">
              Reader theme
            </label>
            <select
              id="reader-theme"
              value={prefs.theme}
              onChange={(e) => updatePrefs({ theme: e.target.value as ReaderTheme })}
              disabled={savingPrefs}
              className="input-base"
            >
              {THEME_OPTIONS.map((opt) => {
                const locked = PLATINUM_READER_THEMES.includes(opt.value) && !isPlatinum;
                return (
                  <option key={opt.value} value={opt.value} disabled={locked}>
                    {opt.label}
                    {locked ? " (Platinum)" : ""}
                  </option>
                );
              })}
            </select>
            {!isPlatinum && (
              <p className="font-noto text-[11px] text-muted">
                Midnight, Sakura and Matrix are Platinum-exclusive themes.
              </p>
            )}
          </div>
          <Toggle
            checked={prefs.autoload}
            onChange={(v) => updatePrefs({ autoload: v })}
            label="Auto-load next chapter"
            disabled={savingPrefs}
          />
          <Toggle
            checked={prefs.showProgressBar}
            onChange={(v) => updatePrefs({ showProgressBar: v })}
            label="Show progress bar"
            disabled={savingPrefs}
          />
        </div>
      </section>

      <section>
        <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <Sparkles className="h-4 w-4 text-plat2" /> Platinum Perks
        </h3>
        <div className="flex flex-col gap-5 rounded-2xl border border-plat/30 bg-plat/5 p-5">
          <div>
            <label htmlFor="tagline" className="mb-1.5 flex items-center gap-1.5 font-syne text-xs font-semibold text-muted">
              Custom profile tagline
              {!isPlatinum && <Lock className="h-3 w-3" />}
            </label>
            {isPlatinum ? (
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                <input
                  id="tagline"
                  value={taglineDraft}
                  onChange={(e) => setTaglineDraft(e.target.value.slice(0, 40))}
                  placeholder="🌍 African Comics Enthusiast"
                  maxLength={40}
                  className="input-base flex-1"
                />
                <button
                  type="button"
                  onClick={handleSaveTagline}
                  disabled={savingTagline || taglineDraft === (profile?.platinumTagline ?? "")}
                  className="btn-ghost shrink-0 text-sm"
                >
                  {savingTagline ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
                </button>
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-muted2 bg-bg3 px-3 py-2.5 font-noto text-xs text-muted">
                Platinum feature — add a one-line tagline shown under your handle.
              </p>
            )}
            {isPlatinum && (
              <p className="mt-1 font-noto text-[11px] text-muted">{taglineDraft.length}/40 characters</p>
            )}
          </div>

          <div>
            <label htmlFor="reminder" className="mb-1.5 flex items-center gap-1.5 font-syne text-xs font-semibold text-muted">
              Daily reading reminder
              {!isPlatinum && <Lock className="h-3 w-3" />}
            </label>
            {isPlatinum ? (
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                <input
                  id="reminder"
                  type="time"
                  value={reminderDraft}
                  onChange={(e) => setReminderDraft(e.target.value)}
                  className="input-base w-auto"
                />
                <button
                  type="button"
                  onClick={() => saveReminderTime(reminderDraft)}
                  disabled={savingReminder || reminderDraft === (profile?.reminderTime ?? "")}
                  className="btn-ghost shrink-0 text-sm"
                >
                  {savingReminder ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
                </button>
                {profile?.reminderTime && (
                  <button
                    type="button"
                    onClick={() => saveReminderTime("")}
                    disabled={savingReminder}
                    className="font-noto text-xs text-muted hover:text-clay2"
                  >
                    Clear
                  </button>
                )}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-muted2 bg-bg3 px-3 py-2.5 font-noto text-xs text-muted">
                Platinum feature — get a daily push reminder to read.
              </p>
            )}
            <p className="mt-1 font-noto text-[11px] text-muted">
              &quot;📖 Time to read! You have new chapters waiting.&quot; — delivered via push
              notification, so enable those above too.
            </p>
          </div>

          {/* DM Feature Overhaul (Part G): universal defaults for every NEW conversation — a
              specific conversation's own DM Settings panel (per-chat "This chat only" option)
              overrides these, per the feature spec. */}
          <div className="border-t border-bg4 pt-4">
            <label className="mb-1.5 flex items-center gap-1.5 font-syne text-xs font-semibold text-muted">
              Default Bubble Style
              {!isPlatinum && <Lock className="h-3 w-3" />}
            </label>
            {isPlatinum ? (
              <div className="flex items-center gap-3 rounded-lg border border-muted2 bg-bg3 px-3 py-2.5">
                <span
                  className={`message-bubble h-7 w-12 shrink-0 bg-clay bubble-style-${profile?.dmPreferences?.bubbleStyle ?? 1}`}
                  style={profile?.dmPreferences?.bubbleColor ? { background: profile.dmPreferences.bubbleColor } : undefined}
                />
                <span className="flex-1 font-noto text-xs text-text">Style {profile?.dmPreferences?.bubbleStyle ?? 1}</span>
                <button type="button" onClick={() => setBubbleStylePickerOpen(true)} className="btn-ghost shrink-0 text-xs">
                  Change
                </button>
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-muted2 bg-bg3 px-3 py-2.5 font-noto text-xs text-muted">
                Platinum feature — pick from 10 message bubble shapes for your DMs.
              </p>
            )}
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 font-syne text-xs font-semibold text-muted">
              Default Bubble Color
              {!isPlatinum && <Lock className="h-3 w-3" />}
            </label>
            {isPlatinum ? (
              <div className="flex items-center gap-3 rounded-lg border border-muted2 bg-bg3 px-3 py-2.5">
                <span className="h-7 w-7 shrink-0 rounded-full" style={{ background: profile?.dmPreferences?.bubbleColor ?? "#c4622d" }} />
                <span className="flex-1 font-noto text-xs text-text">{profile?.dmPreferences?.bubbleColor ?? "Default"}</span>
                <button type="button" onClick={() => setBubbleColorPickerOpen(true)} className="btn-ghost shrink-0 text-xs">
                  Change
                </button>
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-muted2 bg-bg3 px-3 py-2.5 font-noto text-xs text-muted">
                Platinum feature — pick a custom color or gradient for your DM bubbles.
              </p>
            )}
          </div>

          {!isPlatinum && (
            <Link href="/pricing" className="btn-plat w-fit text-sm">
              <Crown className="h-4 w-4" /> Unlock Platinum Perks
            </Link>
          )}
        </div>
      </section>

      <BubbleStylePicker open={bubbleStylePickerOpen} onClose={() => setBubbleStylePickerOpen(false)} />
      <ChatColorPicker open={bubbleColorPickerOpen} onClose={() => setBubbleColorPickerOpen(false)} />

      {profile?.isCreator && (
        <section>
          <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
            <Palette className="h-4 w-4 text-gold" /> Creator Settings
          </h3>
          <div className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-5">
            <Toggle
              checked={profile?.disableDownloads === true}
              onChange={handleDisableDownloads}
              label="Prevent downloads of your posts"
            />
            <p className="font-noto text-[11px] text-muted">
              Hides the Download button in the share sheet for everyone but you, on every post you
              share to the feed from now on.
            </p>

            {/* Default ON (absent reads as true — see creatorSettings.videoWatermark's own doc
                comment in types/index.ts). Applied when someone DOWNLOADS the video, never at upload. */}
            <Toggle
              checked={profile?.creatorSettings?.videoWatermark !== false}
              onChange={handleVideoWatermark}
              label="Add watermark to downloads"
            />
            <p className="font-noto text-[11px] text-muted">
              When someone downloads one of your feed videos, the ÍléOtaku icon and name are
              stamped in the corner of their copy. Your uploaded video is never changed, and downloads
              from private messages are never watermarked. Turn this off to let people save the
              clean original.
            </p>

            <Toggle
              checked={remixAllowed(profile)}
              onChange={handleAllowRemix}
              label="Allow Duet and Stitch"
            />
            <p className="font-noto text-[11px] text-muted">
              Lets others record a Duet beside your videos or Stitch a few seconds of them into their own, with a link
              back to yours. You can always remix your own videos.
            </p>
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-4 font-syne text-sm font-semibold text-text">{ui("Notifications")}</h3>
        <div className="flex flex-col gap-5 rounded-2xl border border-bg4 bg-bg2 p-5">
          <div>
            <p className="mb-3 flex items-center gap-1.5 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
              <Smartphone className="h-3.5 w-3.5" /> Device Notifications
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-syne text-sm font-semibold text-text">{ui("Enable Device Notifications")}</p>
                <p className="font-noto text-xs text-muted">
                  Status:{" "}
                  {pushStatus === "granted"
                    ? "Enabled ✓"
                    : pushStatus === "denied"
                      ? "Disabled"
                      : pushStatus === "unsupported"
                        ? "Not supported in this browser"
                        : "Not set up"}
                </p>
                {pushStatus === "denied" && (
                  <p className="mt-1 max-w-sm font-noto text-xs text-clay2">
                    Notifications are blocked for this site. Re-enable them from your browser&apos;s
                    site settings (usually the padlock icon next to the address bar), then reload.
                  </p>
                )}
              </div>
              {pushStatus !== "denied" && pushStatus !== "unsupported" && (
                <button
                  type="button"
                  onClick={handleEnablePush}
                  disabled={requestingPush || pushStatus === "granted"}
                  className="btn-ghost text-sm"
                >
                  {requestingPush ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : pushStatus === "granted" ? (
                    <Bell className="h-4 w-4" />
                  ) : (
                    <BellOff className="h-4 w-4" />
                  )}
                  {pushStatus === "granted" ? "Enabled" : "Enable Notifications"}
                </button>
              )}
            </div>
          </div>

          {pushStatus !== "granted" ? (
            <p className="rounded-lg border border-dashed border-muted2 bg-bg3 px-3 py-2.5 font-noto text-xs text-muted">
              Enable device notifications above to choose what you get pushed.
            </p>
          ) : (
            <>
              <div className="border-t border-bg4 pt-4">
                <p className="mb-2 flex items-center gap-1.5 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
                  <BookOpen className="h-3.5 w-3.5" /> Reading
                </p>
                <div className="flex flex-col gap-2.5">
                  <Toggle
                    checked={notifPrefs.newChapterFollowedSeries !== false}
                    onChange={(v) => updateNotifPref("newChapterFollowedSeries", v)}
                    label="New chapter from a series in your library"
                  />
                  <Toggle
                    checked={notifPrefs.newChapterFollowedCreator !== false}
                    onChange={(v) => updateNotifPref("newChapterFollowedCreator", v)}
                    label="New chapter from a creator you follow"
                  />
                </div>
              </div>

              <div className="border-t border-bg4 pt-4">
                <p className="mb-2 flex items-center gap-1.5 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
                  <MessageCircle className="h-3.5 w-3.5" /> Social
                </p>
                <div className="flex flex-col gap-2.5">
                  <Toggle checked={notifPrefs.newDM !== false} onChange={(v) => updateNotifPref("newDM", v)} label="New DM received" />
                  <Toggle
                    checked={notifPrefs.commentReply !== false}
                    onChange={(v) => updateNotifPref("commentReply", v)}
                    label="Someone replied to your comment"
                  />
                  <Toggle
                    checked={notifPrefs.postLike !== false}
                    onChange={(v) => updateNotifPref("postLike", v)}
                    label="Someone liked your post"
                  />
                  <Toggle
                    checked={notifPrefs.newFollower !== false}
                    onChange={(v) => updateNotifPref("newFollower", v)}
                    label="New follower"
                  />
                  <Toggle
                    checked={notifPrefs.mention !== false}
                    onChange={(v) => updateNotifPref("mention", v)}
                    label="Someone mentioned you (@handle)"
                  />
                </div>
              </div>

              {profile?.isCreator && (
                <div className="border-t border-bg4 pt-4">
                  <p className="mb-2 flex items-center gap-1.5 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
                    <Palette className="h-3.5 w-3.5" /> Creator
                  </p>
                  <div className="flex flex-col gap-2.5">
                    <Toggle
                      checked={notifPrefs.workApprovedRejected !== false}
                      onChange={(v) => updateNotifPref("workApprovedRejected", v)}
                      label="Work approved/rejected by admin"
                    />
                    <Toggle
                      checked={notifPrefs.tipReceived !== false}
                      onChange={(v) => updateNotifPref("tipReceived", v)}
                      label="Someone tipped you"
                    />
                    <Toggle
                      checked={notifPrefs.newReaderOnSeries !== false}
                      onChange={(v) => updateNotifPref("newReaderOnSeries", v)}
                      label="New reader on your series"
                    />
                    <Toggle
                      checked={notifPrefs.chapterMilestone !== false}
                      onChange={(v) => updateNotifPref("chapterMilestone", v)}
                      label="Chapter reached a reads milestone"
                    />
                  </div>
                </div>
              )}

              <div className="border-t border-bg4 pt-4">
                <p className="mb-2 flex items-center gap-1.5 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
                  <Eye className="h-3.5 w-3.5" /> Profile
                </p>
                <div className="flex flex-col gap-2.5">
                  <Toggle
                    checked={notifPrefs.profileVisit !== false}
                    onChange={(v) => updateNotifPref("profileVisit", v)}
                    label="Someone viewed your profile"
                  />
                  <Toggle
                    checked={notifPrefs.newFollower !== false}
                    onChange={(v) => updateNotifPref("newFollower", v)}
                    label="Someone followed you"
                  />
                </div>
              </div>

              <div className="border-t border-bg4 pt-4">
                <p className="mb-2 flex items-center gap-1.5 font-syne text-xs font-semibold uppercase tracking-wide text-muted">
                  <Megaphone className="h-3.5 w-3.5" /> Platform
                </p>
                <div className="flex flex-col gap-2.5">
                  <Toggle
                    checked={notifPrefs.announcements !== false}
                    onChange={(v) => updateNotifPref("announcements", v)}
                    label="ÍléOtaku announcements"
                  />
                  <Toggle
                    checked={notifPrefs.newFeatures !== false}
                    onChange={(v) => updateNotifPref("newFeatures", v)}
                    label="New features and updates"
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      {myBugReports.length > 0 && (
        <section>
          <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
            <Bug className="h-4 w-4 text-gold" /> My Bug Reports
          </h3>
          <div className="flex flex-col gap-3">
            {myBugReports.map((b) => (
              <div key={b.id} className="rounded-2xl border border-bg4 bg-bg2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-syne text-sm font-semibold text-text">{b.title}</p>
                  <span className="rounded-full bg-bg3 px-2 py-0.5 font-noto text-[10px] uppercase tracking-wide text-muted">
                    {b.status.replace("_", " ")}
                  </span>
                </div>
                <p className="mt-1 font-noto text-[11px] text-muted">{formatTime(b.createdAt)}</p>
                {b.note && (
                  <p className="mt-2 rounded-lg border border-dashed border-gold/40 bg-gold/5 p-2 font-noto text-xs text-gold">
                    Team response: {b.note}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <Gift className="h-4 w-4 text-gold" /> Referral Link
        </h3>
        <div className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-5">
          <p className="font-noto text-xs text-muted">
            Share your invite link — friends who sign up with it are counted as your referrals.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              readOnly
              value={referralUrl}
              onFocus={(e) => e.target.select()}
              className="input-base text-sm"
            />
            <button
              type="button"
              onClick={handleCopyReferral}
              disabled={!referralUrl}
              className="btn-ghost shrink-0 text-sm"
            >
              <Copy className="h-4 w-4" /> Copy
            </button>
          </div>
          <div className="flex gap-6 border-t border-bg4 pt-4">
            <div>
              <p className="font-cinzel text-lg text-gold">{profile?.referralCount ?? profile?.referralStats?.referred.length ?? 0}</p>
              <p className="font-noto text-xs text-muted">{ui("Referrals")}</p>
            </div>
            <div>
              <p className="font-cinzel text-lg text-gold2">{profile?.referralCoins ?? profile?.referralStats?.totalCoins ?? 0}</p>
              <p className="font-noto text-xs text-muted">{ui("Coins earned")}</p>
            </div>
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <ShieldAlert className="h-4 w-4 text-gold" /> Account & Privacy
        </h3>
        <div className="flex flex-col gap-3 rounded-2xl border border-bg4 bg-bg2 p-5">
          <Select
            label="Auto-delete after inactivity"
            value={String(profile?.inactivityDeleteAfter ?? 6)}
            onChange={(e) => handleInactivityChange(e.target.value)}
            disabled={savingInactivity}
            options={INACTIVITY_OPTIONS}
          />
          <p className="font-noto text-xs text-muted">
            Your account will be permanently deleted if you don&apos;t log in within this period.
            You&apos;ll receive a warning email 2 weeks before deletion.
          </p>

          <div className="border-t border-bg4 pt-4">
            <div className="flex items-center gap-1.5">
              <Toggle
                checked={isPlatinum && profile?.hideProfileVisits === true}
                onChange={(v) => handleHideProfileVisits(v)}
                disabled={!isPlatinum}
                label={isPlatinum ? "Hide my profile visits" : "Hide my profile visits (Platinum)"}
              />
              {!isPlatinum && <Lock className="h-3 w-3 text-muted" />}
            </div>
            <p className="mt-2 font-noto text-xs text-muted">
              Free users can see that someone visited but not who. Platinum visitors are anonymous
              by default.
            </p>
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <ShieldOff className="h-4 w-4 text-gold" /> Blocked Users
        </h3>
        {blockedLoading ? (
          <Skeleton className="h-16 w-full rounded-2xl" />
        ) : blockedUsers.length === 0 ? (
          <p className="rounded-2xl border border-bg4 bg-bg2 p-5 font-noto text-sm text-muted">
            ✓ You haven&apos;t blocked anyone
          </p>
        ) : (
          <div className="flex flex-col gap-2 rounded-2xl border border-bg4 bg-bg2 p-3">
            {blockedUsers.map(({ uid: blockedUid, profile: b, blockedAt }) => (
              <div key={blockedUid} className="flex items-center gap-3 rounded-xl p-2">
                {b?.photoURL ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
            loading="lazy" src={b.photoURL} alt={b.displayName} className="h-9 w-9 shrink-0 rounded-full object-cover" />
                ) : (
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-syne text-xs font-bold text-ivory"
                    style={{ backgroundColor: stringToColor(b?.displayName ?? blockedUid) }}
                  >
                    {b ? initials(b.displayName) : <UserX className="h-4 w-4" />}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-syne text-sm font-semibold text-text">
                    {b?.displayName ?? "Deleted user"}
                  </p>
                  {b?.handle && <p className="truncate font-noto text-xs text-muted">@{b.handle}</p>}
                  <p className="font-noto text-[11px] text-muted">Blocked {formatBlockedDate(blockedAt)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleUnblock(blockedUid)}
                  disabled={unblockingUid === blockedUid}
                  className="btn-ghost shrink-0 text-xs"
                >
                  {unblockingUid === blockedUid ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserX className="h-3.5 w-3.5" />}
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Beta feedback: "Add feedback via profile settings and shake-to-report." Hidden entirely
          past the beta cutoff, same rule the footer's own feedback link and ShakeReporter use. */}
      {new Date() < BETA_FEEDBACK_CUTOFF && (
        <section>
          <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
            <MessageCircle className="h-4 w-4 text-gold" /> Beta Feedback
          </h3>
          <div className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-noto text-sm font-semibold text-text">{ui("Send Feedback")}</p>
                <p className="mt-0.5 font-noto text-xs text-muted">Having issues or ideas? We read everything.</p>
              </div>
              <button type="button" onClick={() => setFeedbackOpen(true)} className="btn-ghost shrink-0 px-3 py-1.5 text-sm text-clay2">
                Open →
              </button>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-bg4 pt-4">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 shrink-0 text-muted" />
                <div>
                  <p className="font-noto text-sm text-text">Shake to Report</p>
                  <p className="mt-0.5 font-noto text-xs text-muted">Shake your phone anywhere to open feedback</p>
                </div>
              </div>
              <Toggle checked={shakeEnabled} onChange={handleShakeToggle} />
            </div>
          </div>
        </section>
      )}

      <FeedbackModal open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />

      <section>
        <h3 className="mb-4 font-syne text-sm font-semibold text-clay2">{ui("Danger Zone")}</h3>
        <div className="flex flex-col gap-4 rounded-2xl border border-clay/30 bg-clay/5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-syne text-sm font-semibold text-text">{ui("Export your data")}</p>
              <p className="font-noto text-xs text-muted">
                Download your profile and reading history as JSON.
              </p>
            </div>
            <button type="button" onClick={handleExport} disabled={exporting} className="btn-ghost text-sm">
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Export Data
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-clay/20 pt-4">
            <div>
              <p className="font-syne text-sm font-semibold text-text">{ui("Delete account")}</p>
              <p className="font-noto text-xs text-muted">
                This permanently deletes your account and all your data.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDeleteModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-full bg-red-600 px-5 py-2.5 font-syne text-sm font-semibold text-ivory transition-colors hover:bg-red-500"
            >
              <AlertTriangle className="h-4 w-4" /> Delete Account
            </button>
          </div>
        </div>
      </section>

      <Modal
        open={deleteModalOpen}
        onClose={() => {
          if (!deleting) {
            setDeleteModalOpen(false);
            setDeleteConfirmText("");
            setDeletePassword("");
          }
        }}
        title="Delete your account?"
      >
        <div className="flex flex-col gap-4">
          <p className="font-noto text-sm text-text">
            This permanently deletes your account, all your content, reading history, coins, and
            earned revenue. This cannot be undone.
          </p>
          <div>
            <label htmlFor="delete-confirm" className="mb-1.5 block font-noto text-xs text-muted">
              Type <span className="font-semibold text-clay2">DELETE</span> to confirm
            </label>
            <input
              id="delete-confirm"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="DELETE"
              className="input-base"
              autoComplete="off"
            />
          </div>
          {deleteNeedsPassword && (
            <div>
              <label htmlFor="delete-password" className="mb-1.5 block font-noto text-xs text-muted">
                Confirm your password
              </label>
              <input
                id="delete-password"
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Password"
                className="input-base"
                autoComplete="current-password"
              />
              <p className="mt-1 font-noto text-xs text-muted">
                Required so we can fully remove your login, not just your data.
              </p>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setDeleteModalOpen(false);
                setDeleteConfirmText("");
                setDeletePassword("");
              }}
              disabled={deleting}
              className="btn-ghost text-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              disabled={deleting || deleteConfirmText !== "DELETE" || (deleteNeedsPassword && !deletePassword)}
              className="inline-flex items-center gap-2 rounded-full bg-red-600 px-5 py-2.5 font-syne text-sm font-semibold text-ivory transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <AlertTriangle className="h-4 w-4" />}
              Delete Forever
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={updateAgeOpen} onClose={() => setUpdateAgeOpen(false)} title="Update your age">
        <div className="flex flex-col gap-4">
          <p className="font-noto text-sm text-muted">Used only to hide mature content from readers under 18.</p>
          <select className="input-base" value={newBirthYear} onChange={(e) => setNewBirthYear(e.target.value)}>
            <option value="" disabled>
              Select year
            </option>
            {SETTINGS_BIRTH_YEARS.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setUpdateAgeOpen(false)} className="btn-ghost text-sm">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleUpdateAge}
              disabled={savingAge || !newBirthYear}
              className="btn-primary text-sm disabled:opacity-50"
            >
              {savingAge ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

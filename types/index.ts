export type SubscriptionTier = "free" | "plus" | "platinum";

export type UserRole = "reader" | "creator" | "admin";

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  bio?: string;
  role: UserRole;
  tier: SubscriptionTier;
  /** Spendable total of the two separate coin buckets. */
  coins: number;
  /** Purchased Coins backed by a verified Paystack coin-pack settlement. */
  paidCoins?: number;
  /** Phantom Coins: promotional rewards, referral/reading rewards, roulette prizes and pack bonuses. */
  bonusCoins?: number;
  favorites: string[];
  following: string[];
  /** UIDs of users who follow this profile — the inverse edge of `following`. */
  followers?: string[];
  /** Public @handle used for the /creator/[handle] profile route. */
  handle?: string;
  /** Lowercased mirrors of `handle`/`displayName`, kept in sync on every profile save — powers
   * client-side substring search (Firestore has no native "contains" query). */
  handleLower?: string;
  displayNameLower?: string;
  /** A publishing house/studio account, as distinct from an individual creator — changes the
   * verified-badge color (purple vs blue) wherever badges are shown. */
  isPublisher?: boolean;
  /** Flags mirrored onto the profile doc so security rules and UI can check them directly. */
  isCreator?: boolean;
  /** Set by a super admin; only a super admin may restore creator access. */
  creatorAccessRevoked?: boolean;
  creatorAccessChangedAt?: string;
  creatorAccessReason?: string | null;
  /** Display copy of creatorMonetization/{uid} (lib/monetization.ts), written only by the server.
   * Server checks never trust it; they read the record. */
  monetized?: boolean;
  monetizedAt?: string | null;
  onboardingCompletedAt?: string;
  onboardingVersion?: number;
  isAdmin?: boolean;
  isPlatinum?: boolean;
  /** ISO date the current Platinum subscription (if any) is active until. */
  platinumUntil?: string;
  /** Oba (lib/oba.ts), the tier above Platinum: paid-through date, server-written only. */
  obaUntil?: string;
  /** Referral-roulette pass end (ISO, server-written): Platinum features with no credits. */
  platinumPassUntil?: string;
  /** In-memory only (hooks/useAuth.ts): Platinum is on because of a pass, not a payment. */
  platinumViaPass?: boolean;
  /** Blue checkmark for verified creators. */
  verified?: boolean;
  /** Badge for creators who joined during ÍléOtaku's founding cohort. */
  foundingCreator?: boolean;
  /** Manga/series IDs the user has saved to their personal library. */
  readingList?: string[];
  /** Missing Features sprint, Part 10 — up to 3 of this creator's own feed post ids, shown first
   * (with a 📌 badge) on their profile's Posts tab. */
  pinnedPosts?: string[];
  /** Missing Features sprint, Part 15 — this account's own referral code (their handle, once set,
   * or a short random code assigned at signup). `ileotaku.com/join?ref={referralCode}`. */
  referralCode?: string;
  /** Credited at most once for the account, using a trusted server claim record. */
  referredBy?: string;
  referralStats?: { referred: string[]; totalCoins: number };
  /** Missing Features sprint, Part 17 — UI language, independent of any creator content's own
   * (untranslated) language. Persisted to Firestore for a signed-in reader; a logged-out visitor's
   * choice lives in localStorage only (see lib/i18n.ts). */
  language?: "en" | "fr" | "yo" | "sw" | "ha";
  /** LEGACY, untrusted: written by older signups (and the 0.12 Android app) straight from the
   * browser, so nothing reads them any more. Age protection uses the server-only fields below. */
  birthYear?: number;
  isAdult?: boolean;
  /** Age protection (lib/agePolicy.ts). All written by the server only; firestore.rules lock
   * them. The date of birth itself lives in ageRecords/{uid}, which no browser can read. */
  ageConfirmedAt?: string;
  /** Midnight UTC on the 18th birthday. */
  adultFrom?: string;
  /** Recorded date of birth is under 13: the account can't be used until an admin deals with it. */
  ageBlocked?: boolean;
  /** An admin checked an ID photo and confirmed 18+. */
  adultVerifiedAt?: string;
  adultVerification?: { status: "pending" | "rejected"; submittedAt: string; reason?: string };
  /** The person's own opt-in to explicit (R) works; only counts once adultVerifiedAt is set. */
  showExplicit?: boolean;
  /** Missing Features sprint, Part 19 — an external storefront link (Printful, Shopify, Selar,
   * ...), shown as a "🛍 Shop Merch" button on the creator's public profile. */
  merchUrl?: string;
  /** Per-manga last-read position, keyed by manga id — powers the profile's "Currently Reading" grid. */
  readingProgress?: Record<string, ReadingProgressEntry>;
  /** Total chapters read across all series — a simple lifetime counter. */
  chaptersRead?: number;
  /** ISO date of the last chapter read. */
  lastReadAt?: string;
  /** IDs of unlocked achievements (see lib/achievements.ts for the full catalog). */
  achievements?: string[];
  favoriteGenre?: string;
  preferences?: ReadingPreferences;
  notifications?: NotificationPreferences;
  /** Which admin console a staff account sees — only meaningful when isAdmin is true. */
  adminType?: AdminType;
  /** Which Platinum plan is active — only meaningful when isPlatinum is true. */
  platinumTier?: PlatinumTier;
  /** Hourly Platinum (lib/payments.ts): hours bought in the current Mon–Sun week, capped at 5. */
  platinumHours?: { week: string; hours: number };
  /** Date-only string ("YYYY-MM-DD") of the last daily-roulette spin, for the once-a-day gate. */
  lastRouletteSpin?: string;
  /** Date-only strings ("YYYY-MM-DD") marking each day the user read something, for the streak. */
  streakDays?: string[];
  /** How many people signed up using this user's referral link. */
  referralCount?: number;
  /** Total coins earned from referrals. */
  referralCoins?: number;
  /** Blue checkmark distinct from `verified` (founding-cohort creators) — general trust badge
   * shown next to a display name in comments and elsewhere. */
  isVerified?: boolean;
  /** Which kind of account `isVerified` badge represents — changes badge color (blue vs purple)
   * and copy wherever it's shown. Only meaningful when isVerified is true. */
  verifiedType?: "creator" | "publisher" | null;
  /** ISO timestamp a paid "white" (general, verifiedType null) verification lapses at — set when
   * an approved non-Platinum account is verified or renews with coins (see lib/payments.ts's
   * purchaseWhiteVerification). Absent means permanent: Platinum, Creator and Publisher
   * verification never expires. Deliberately kept after it lapses (isVerified flips to false, this
   * field stays) so the Settings tab can still offer "Renew Verification". */
  verificationExpiresAt?: string | null;
  /** A one-time surprise popup (emoji + message) shown the next time this account loads the app,
   * then deleted by components/layout/GiftPopup.tsx. Set by an admin; users can clear their own. */
  pendingGift?: { emoji: string; message: string; title?: string };
  /** ÍléOtaku's own actual founder — a single account, set manually (never through the
   * creator/publisher verify flow), distinct from `foundingCreator` (the early-cohort-creator
   * badge below). Recolors the verified checkmark gold everywhere it renders — see
   * components/ui/VerificationBadge.tsx, the one place this is actually read. */
  isFounder?: boolean;
  /** Beta feedback: "Allow free users to buy 1hr ads free with coins." ISO timestamp — while
   * `now < adsFreeUntil`, every ad component (see lib/ads.ts's isAdsFree) treats this account
   * like a Platinum one for ad-gating purposes only; nothing else about the account changes. */
  adsFreeUntil?: string;
  /** Beta feedback: "Creators should also be able to stop people from downloading their videos,
   * pics, or posts by toggling it in profile settings." Only meaningful for isCreator accounts —
   * when true, FeedShareSheet hides the Download button on this creator's own feed posts. */
  disableDownloads?: boolean;
  /** Count of moderation strikes from actioned reports — feeds account-suspension logic. */
  strikeCount?: number;
  /** ISO date the account is suspended until, if a moderator has taken that action. */
  suspendedUntil?: string;
  /** Anti-cheat hold (lib/antiCheat.ts): set by the server, lifted only by an admin review. */
  antiCheatHold?: { caseId: string; since: string; reason: string; prevSuspendedUntil?: string };
  antiCheatWarnedAt?: string;
  /** Set by a Permanent Ban moderation action. A banned account is not deleted, just locked out. */
  isBanned?: boolean;
  /** When/why a Permanent Ban was applied — set alongside isBanned, kept even if it's later
   * lifted so the account's moderation history isn't lost. */
  bannedAt?: string;
  bannedReason?: string;
  /** Preset id for the profile cover banner's background — see COVER_STYLES in
   * components/profile/CoverStylePicker.tsx for the six available options. */
  coverStyle?: CoverStyleId;
  /** Premium cosmetic profile-cover presets unlocked with Phantom Coins. */
  ownedCoverStyles?: CoverStyleId[];
  /** Beta feedback: "add cover photo too, not just colors." A cropped image uploaded from the cover picker;
   * when present it's shown instead of the `coverStyle` gradient. null/absent = use the gradient. */
  coverPhotoURL?: string | null;
  /** Two-letter (or short) country/region label shown on the public creator profile's About tab. */
  country?: string;
  socialLinks?: SocialLinks;
  /** FCM registration tokens for this device/browser (one user may have several across
   * devices) — used by the notification-sending Cloud Function to deliver push notifications. */
  fcmTokens?: string[];
  /** Denormalized mirror of whether `users/{uid}/spotifyAuth` exists (Sprint 9d's real
   * Authorization Code OAuth connection) — kept on the profile so any page checking "is this
   * user's Spotify connected" (NowPlayingCard, SpotifyMiniPlayer, the manga/creator pages) can
   * read it off the profile they already fetched instead of a second Firestore round-trip. Set
   * true by the OAuth callback page, cleared by disconnectSpotify(). */
  spotifyConnected?: boolean;
  /** Opt-out for showing this user's Now Playing status to others — defaults to visible
   * (`undefined`/`true`) when connected; only an explicit `false` hides it. */
  showNowPlaying?: boolean;
  /** Optional Spotify-native Jam invitation shared by the owner. Visitors join in Spotify, not in ÍléOtaku. */
  spotifyJamInviteUrl?: string;

  /* ---------------------------- Sprint 9e: reading activity sharing ---------------------------- */

  /** Master on/off for sharing reading activity at all — defaults to visible (`undefined`/`true`)
   * for every account, free or Platinum; only an explicit `false` opts out entirely. */
  showReadingActivity?: boolean;
  /** Who can see it when `showReadingActivity` is on. Free accounts are hard-locked to
   * "everyone" by every read site in this codebase (see lib/readingActivity.ts) regardless of
   * what this field holds — "followers"/"nobody" only take effect for `isPlatinum` accounts. */
  readingActivityVisibility?: "everyone" | "followers" | "nobody";

  /* ---------------------------- Sprint 9e: Platinum perks ---------------------------- */

  /** One-line tagline shown under the handle on this user's own profile — Platinum-exclusive,
   * max 40 characters (enforced at save time in SettingsTab). */
  platinumTagline?: string;
  /** "HH:mm" 24-hour local time-of-day for the daily reading-reminder push notification —
   * Platinum-exclusive. Absent/undefined means no reminder is scheduled. */
  reminderTime?: string;
  /** Platinum-exclusive: when true, this account's visits to OTHER people's profiles are
   * recorded as anonymous (see lib/profileVisits.ts's recordVisit) rather than attributed. Has
   * no effect on visits made by free accounts, which are always attributed regardless. */
  hideProfileVisits?: boolean;
  /** Oba: watch other people's stories without being added to their viewer list. Honoured by the
   * viewer's own app (lib/stories.ts shouldRecordStoryView), so it only hides the member's own views. */
  ghostStoryViews?: boolean;
  /** DM overhaul (Platinum-exclusive): this account's own default message-bubble style/color,
   * applied to every message THEY send, everywhere it renders — a group chat naturally ends up
   * with each member's bubbles looking different, styled by their own preference rather than the
   * viewer's. `universalBubble: false` means `bubbleColor`/`bubbleStyle` only apply as this
   * account's default for brand-new conversations; a specific conversation's own
   * participantColors.{uid} (set from that chat's own DM settings) still overrides it either way. */
  dmPreferences?: {
    /** 1-10, matching globals.css's .bubble-style-N classes. */
    bubbleStyle?: number;
    bubbleColor?: string;
    universalBubble?: boolean;
    /** Platinum-only control (DM Settings → Privacy → "Send read receipts") — a free account has
     * no say in this and always sends theirs when the message they're reading is from a Platinum
     * sender (read receipts are that sender's paid feature, not the reader's to withhold).
     * Defaults to true (undefined counts as on) so an account that's never touched the toggle
     * still sends receipts normally. */
    sendReadReceipts?: boolean;
  };
  /** Beta feedback: "Shake to Report." Firestore mirror of the 'ileotaku-shake-feedback'
   * localStorage flag — ShakeReporter's fallback source of truth when localStorage has been
   * cleared (a new browser, private mode, etc.), synced from Profile → Settings' toggle. Absent
   * entirely for an account that's never touched the toggle (never asked, or asked and dismissed
   * without a Firestore session available yet) — ShakeReporter treats that the same as false. */
  shakeReportEnabled?: boolean;
  /** DM overhaul (Part B, "My Uploads" tab): this account's own uploaded wallpaper images
   * (Cloudinary URLs, under wallpapers/{uid}/), most-recently-added last. Kept on the profile
   * rather than a subcollection since it's a short, simple list with no per-item metadata. */
  uploadedWallpapers?: string[];
  /** Per-notification-category push preferences (Sprint "Polish-2" Part 6) — a key absent from
   * this object defaults to "on", so an account that predates this feature (or hasn't touched
   * Settings yet) still gets every push it would have before. In-app notifications (the bell/
   * notifications collection) are never gated by this; only whether createNotification() also
   * fires a device push is. */
  notificationPreferences?: NotificationCategoryPreferences;

  /* ---------------------------- Sprint 9d: inactivity auto-deletion ---------------------------- */

  /** Months of inactivity before the account is auto-deleted, or "never" to opt out entirely.
   * Read as 6 wherever a profile predates this field (see the Settings tab and
   * scripts/check-inactive-accounts.js, which both apply that same default explicitly rather
   * than relying on Firestore to have written it). */
  inactivityDeleteAfter?: 1 | 3 | 6 | 8 | 12 | "never";
  /** ISO date string (this codebase's date convention throughout — see `createdAt`/`updatedAt`
   * below) of the most recent significant action: sign-in, profile edit, chapter read, post,
   * DM, or comment. upsertUserProfile() stamps this on every write; a handful of call sites that
   * don't otherwise touch the profile call updateLastActive() directly (see lib/firestore.ts). */
  lastActiveAt?: string;
  /** Whether the 2-weeks-before-deletion warning email has already gone out for the *current*
   * inactivity countdown — reset to false the next time lastActiveAt advances, so a user who
   * logs back in and later goes inactive again gets warned again. */
  deletionWarningEmailSent?: boolean;
  /** ISO date string the account is actually scheduled to be deleted, set when the warning email
   * goes out (now + 14 days) — null until then. */
  scheduledDeletionAt?: string | null;

  /** Beta feedback: a birthday feature. Stored as "MM-DD" ONLY — deliberately no year, so a
   * public profile can show "🎂 Birthday: March 15" without ever revealing age. Optional; absent
   * or null means the user never set one (null is the explicit "I cleared it" value EditProfile-
   * Modal writes, since Firestore's updateDoc rejects a literal `undefined`). See lib/birthday.ts
   * for the today-matching/notification logic. */
  birthday?: string | null;

  /** Per-creator settings that aren't specific to any one work — kept as its own nested object
   * (rather than flat top-level fields) so it reads as one clearly-creator-only bundle. */
  creatorSettings?: {
    /** Beta feedback: "downloaded videos should have our own unique watermark." Applied when a
     * video is DOWNLOADED (lib/videoDownload.ts), never at upload. Default ON (absent/undefined
     * reads as true) so a creator who never visits this setting is still protected; an explicit
     * `false` lets people download the clean original. */
    videoWatermark?: boolean;
    /** Whether others may Duet or Stitch your videos. Unset follows "Prevent downloads" (off when
     * downloads are blocked), so creators who blocked downloads before this setting existed stay opted out. */
    allowRemix?: boolean;
  };

  createdAt: string;
  updatedAt: string;
}

export type CoverStyleId = "default" | "clay" | "gold" | "green" | "plat" | "purple" | "sakura" | "aurora" | "midnight" | "nebula" | "ocean" | "ember";

export interface SocialLinks {
  twitter?: string;
  instagram?: string;
  website?: string;
}

export type PlatinumTier = "monthly" | "annual" | "student" | "family" | "hourly" | "oba_monthly" | "oba_annual";

export interface ReadingProgressEntry {
  title: string;
  coverURL: string;
  chapterIndex: number;
  chapterLabel: string;
  totalChapters: number;
  progress: number;
  updatedAt: string;
  /** Prose only — which paragraph (0-based) the reader last scrolled to within `chapterIndex`,
   * so resuming a prose chapter can restore mid-chapter position rather than just the chapter. */
  paragraphIndex?: number;
}

/** "light" predates Sprint 9e's 5-theme lineup and is kept only so old saved preferences don't
 * break the type — the theme picker (Settings + reader toolbar) never offers it as a choice
 * anymore, having effectively been superseded by "sepia" for the same "less contrast than dark"
 * role. Dark and Sepia are free; Midnight/Sakura/Matrix are Platinum-exclusive. */
export type ReaderTheme = "dark" | "sepia" | "light" | "midnight" | "sakura" | "matrix";
export const FREE_READER_THEMES: ReaderTheme[] = ["dark", "sepia"];
export const PLATINUM_READER_THEMES: ReaderTheme[] = ["midnight", "sakura", "matrix"];

export interface ReadingPreferences {
  mode: "scroll" | "paged";
  theme: ReaderTheme;
  autoload: boolean;
  showProgressBar: boolean;
}

export interface NotificationPreferences {
  chapterAlerts: boolean;
  announcements: boolean;
}

/** The granular per-category push toggles behind Settings → Notifications' full preference
 * list (Sprint "Polish-2" Part 6) — every key is optional and defaults to "on" when absent, so
 * createNotification() only ever suppresses a push when a reader has explicitly turned a
 * category off. Grouped in comments the same way the Settings UI groups its checkboxes.
 *
 * A few of these categories (newDM, postLike, newReaderOnSeries, chapterMilestone, newFeatures)
 * don't have a live notification trigger wired up elsewhere in this codebase yet — the toggle
 * still saves correctly and is ready for when one is added, it just has nothing to gate today. */
export interface NotificationCategoryPreferences {
  /* Reading */
  newChapterFollowedSeries?: boolean;
  newChapterFollowedCreator?: boolean;
  /* Social */
  newDM?: boolean;
  commentReply?: boolean;
  postLike?: boolean;
  newFollower?: boolean;
  mention?: boolean;
  /* Creator (only meaningful/shown for isCreator accounts) */
  workApprovedRejected?: boolean;
  tipReceived?: boolean;
  newReaderOnSeries?: boolean;
  chapterMilestone?: boolean;
  /* Profile */
  profileVisit?: boolean;
  /* Platform */
  announcements?: boolean;
  newFeatures?: boolean;
}

export type AdminType = "super" | "sub" | "accountant" | "technical" | "community";

export interface Manga {
  id: string;
  title: string;
  slug: string;
  coverURL: string;
  synopsis: string;
  genres: string[];
  status: "ongoing" | "completed" | "hiatus";
  authorId: string;
  authorName: string;
  rating: number;
  views: number;
  isPlatinum: boolean;
  chapterCount: number;
  updatedAt: string;
  createdAt: string;
}

export interface MangaDetail extends Manga {
  chapters: Chapter[];
  relatedMangaIds: string[];
  totalLikes: number;
  totalComments: number;
}

export interface Chapter {
  id: string;
  mangaId: string;
  number: number;
  title: string;
  pages: string[];
  isPlatinum: boolean;
  coinPrice?: number;
  releasedAt: string;
  views: number;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderPhotoURL?: string;
  /** Denormalized onto the message at send-time so the chat UI can show the ✦ badge without a lookup. */
  senderIsPlatinum?: boolean;
  /** 5-tier verification overhaul: denormalized the same way, for getVerificationBadge. */
  senderIsFounder?: boolean;
  senderIsAdmin?: boolean;
  senderIsVerified?: boolean;
  senderVerifiedType?: "creator" | "publisher" | null;
  text: string;
  createdAt: string;
  isEdited?: boolean;
  editedAt?: string;
  isDeleted?: boolean;
  deletedAt?: string;
}

export type WorkStatus = "pending" | "approved" | "published" | "rejected";

/** A creator work's content type. "prose" (Part 2's Wattpad-style stories) reads its chapters as
 * plain text rather than image pages — see PublishedChapter's `content`/`wordCount` fields and
 * app/story/[workId]/page.tsx, its dedicated reader. Everything else still reads through
 * /manga/[id] and app/reader's image-page viewer. */
export type WorkFormat = "manga" | "manhwa" | "manhua" | "prose";

export interface CreatorWork {
  id: string;
  creatorId: string;
  title: string;
  description: string;
  coverURL: string;
  genres: string[];
  status: WorkStatus;
  views: number;
  earnings: number;
  /** Set on an approved work to pin it in featured rails across the site. */
  isFeatured?: boolean;
  /** Flags a work as an original African-creator title (vs. licensed/aggregated content) for
   * the "🌍" badges and African-original filters shown elsewhere in the catalog. */
  isAfricanOriginal?: boolean;
  /** Moderator's written reason, set when status is "rejected" — shown back to the creator and
   * offered again if they use the Works tab's "re-review" option. */
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;

  /* ------------------- Sprint 9f: publish pipeline (set on admin approval) ------------------- */

  /** ISO date the work first went live — absent until status reaches "published". */
  publishedAt?: string;
  /** Denormalized from the creator's profile at approval time so cards and the reader never
   * need a second lookup just to render a byline/avatar. */
  authorName?: string;
  authorHandle?: string;
  authorPhotoURL?: string;
  /** Denormalized from the creator's profile at approval time — powers the verified checkmark
   * next to their name on Explore's African Originals cards without a second profile lookup. */
  authorVerified?: boolean;
  /** Beta feedback bug: search results/cards only ever had the bare boolean above, so every
   * creator showed the white "General" badge regardless of their real tier. This is the
   * creator's 5-tier badge (see lib/verification.ts's VerificationTier), denormalized alongside
   * authorVerified at the same approval-time write — render it via tierToBadgeUser(). */
  authorVerifiedType?: string | null;
  /** Equal to this doc's own id — mirrored onto the doc so pages that only hold a
   * publishedSeries summary (which has no `id` field of its own beyond the doc id) still carry
   * an explicit `seriesId` for links back into /manga/[id] and the chapters subcollection. */
  seriesId?: string;
  /** Alias of coverURL kept in step for the publishedSeries summary and Explore cards, which
   * read `coverImage` rather than `coverURL`. */
  coverImage?: string;
  totalReads?: number;
  totalBookmarks?: number;
  averageRating?: number;
  /** Free text historically ("Manga"/"Manhwa"/...); new submissions write one of WorkFormat's
   * lowercase values via the creator dashboard's format selector — display code lowercases
   * before comparing so older, capitalized values still match. */
  format?: string;
  language?: string;
  contentRating?: string;
  updateSchedule?: string;
  chapterCount?: number;
  /** Missing Features sprint, Part 11/14/16/18 — mirrors the identically-named fields on
   * PublishedSeries; see that interface's doc comments. */
  nextChapterExpected?: string;
  contentWarnings?: string[];
  trailerUrl?: string;
  ageRating?: "G" | "PG" | "PG-13" | "R";

  /** Copyright certificate, generated once on approval — see /creator/certificate/[certId]. */
  certId?: string;
  issuedAt?: string;
  registrationNumber?: string;
}

/** Public-facing summary written to top-level `publishedSeries/{workId}` on approval —
 * denormalized off `CreatorWork` so Explore, /manga/[id], and /creator/[handle]'s Works tab can
 * query and render a creator's published catalog without needing read access to the
 * `creatorWorks` collection's pending/rejected entries (which stay private to the creator and
 * admins). Deliberately the same field shape as the fields Part A adds to `CreatorWork` itself. */
export interface PublishedSeries {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle?: string;
  authorPhotoURL?: string;
  authorVerified?: boolean;
  /** See CreatorWork.authorVerifiedType's doc comment — same denormalized 5-tier badge. */
  authorVerifiedType?: string | null;
  title: string;
  description: string;
  coverImage: string;
  genres: string[];
  source: "creator" | "public_domain" | "open_license";
  license?: string;
  licenseURL?: string;
  originalSourceURL?: string;
  attribution?: string;
  isClassic?: boolean;
  isPublicDomain?: boolean;
  creatorPayoutsEnabled?: boolean;
  /** Chapter pricing policy (app/api/works/pricing). Licensed/public-domain works are priced only
   * by admins, with "fixed" or "free" (lib/chapterPricing.ts). */
  pricingMode?: "creator" | "free" | "fixed";
  fixedChapterPrice?: number;
  pricingLockedByAdmin?: boolean;
  publicDomainAuthorDeathYear?: number;
  gutendexId?: number;
  /** See WorkFormat — a prose work is browsed/read at /story/[id] instead of /manga/[id]. */
  format: string;
  language: string;
  contentRating: string;
  updateSchedule: string;
  totalReads: number;
  totalBookmarks: number;
  averageRating: number;
  chapterCount: number;
  publishedAt: string;
  certId?: string;
  issuedAt?: string;
  registrationNumber?: string;
  /** Mirrored from CreatorWork.isFeatured — powers Explore's "Featured Creator Works" rail
   * without needing read access to the (creator-private) creatorWorks collection. */
  isFeatured?: boolean;
  /** Sum of every chapter's wordCount, kept in step by addChapter() — prose works only. */
  totalWordCount?: number;
  /** Admin's "Suspend Series" (Sprint "Polish-2" Part 2's Review Series panel) — true hides this
   * series from every reader-facing query (Explore, Browse, search all read from the same
   * getAllPublishedSeries()/getPublishedSeries() this filters by default) without touching its
   * chapters or any reader's unlock records, so "Restore Series" can bring it straight back. */
  isHidden?: boolean;
  /** Missing Features sprint, Part 11 — ISO date string; shown on the series page as "Next
   * chapter: Oct 21" alongside `updateSchedule`. */
  nextChapterExpected?: string;
  /** Missing Features sprint, Part 14 — content warning chips selected at creation/edit time. */
  contentWarnings?: string[];
  /** Missing Features sprint, Part 16 — a short trailer video, uploaded to Cloudinary. */
  trailerUrl?: string;
  /** Missing Features sprint, Part 18 — G/PG/PG-13/R, set by the admin approving the series (or
   * defaulted from the creator's own submission). Absent on any series predating the age gate —
   * treated as non-restricted (see isAdultContent() in lib/ageGate.ts). */
  ageRating?: "G" | "PG" | "PG-13" | "R";
}

/** One chapter of a creator-published work, stored at `series/{workId}/chapters/{chapterId}`.
 * A manga/manhwa/manhua chapter populates `images`; a prose chapter (format: "prose") instead
 * populates `content`/`wordCount`/`estimatedReadTime` and leaves `images` empty — see
 * app/story/[workId]/page.tsx, the reader that renders the latter. */
export interface PublishedChapter {
  id: string;
  chapterNumber: number;
  title: string;
  images: string[];
  coinPrice: number;
  /** "draft" (Sprint "Polish-2" Part 1's Turn to Draft) hides a chapter from every reader-facing
   * query — see getSeriesChapters/subscribeToSeriesChapters in lib/publishedSeries.ts, both of
   * which filter it out by default — while keeping it in the creator's own Manage Chapters panel
   * (which explicitly opts in via `includeDrafts: true`) so it can be edited or re-published. */
  status: "published" | "draft";
  publishedAt: string;
  /** Platinum early access (lib/earlyAccess.ts): a Firestore Timestamp on the doc, an ISO string
   * in the chapter index. Members read it now; everyone else after this moment. */
  earlyAccessUntil?: string | { seconds: number; toMillis?: () => number } | null;
  /** Prose-only: the chapter's full text. */
  content?: string;
  /** Prose-only: word count of `content`, computed at write time. */
  wordCount?: number;
  /** Prose-only: minutes, estimated from wordCount at ~200 words/minute. */
  estimatedReadTime?: number;
  /** Per-chapter read count (Sprint "Polish-2" Part 1) — bumped by incrementChapterReads()
   * alongside the series-wide totalReads counter every reader already bumps. Absent/0 on any
   * chapter published before this field existed. */
  readCount?: number;
}

/** A chapter saved but not yet published — series/{workId}/draftChapters/{draftId}. Same shape
 * as PublishedChapter minus `status`/`publishedAt` (a draft isn't live yet, so neither applies)
 * plus its own `savedAt`. */
export interface ChapterDraft {
  id: string;
  chapterNumber: number;
  title: string;
  images: string[];
  coinPrice: number;
  savedAt: string;
  content?: string;
  wordCount?: number;
  estimatedReadTime?: number;
  earlyAccess?: boolean;
}

/** A creator-to-creator series handoff, pending the recipient's decision — see
 * lib/publishedSeries.ts's requestOwnershipTransfer/respondToOwnershipTransfer. */
export interface OwnershipTransferRequest {
  id: string;
  workId: string;
  workTitle: string;
  fromUid: string;
  fromDisplayName: string;
  toUid: string;
  toHandle: string;
  status: "pending" | "accepted" | "declined";
  createdAt: string;
  respondedAt?: string;
}

/** One document at `handles/{handleLower}` — a pure reservation record, nothing else. Its mere
 * existence (and `uid`) is what makes a handle unique: lib/handles.ts's claimHandle() creates/
 * moves this in the same Firestore transaction as the users/{uid}.handle it backs, and
 * firestore.rules refuses any write to it that isn't either a fresh claim or its own owner. Keyed
 * by the LOWERCASED handle so "EliteReader" and "elitereader" can't both be claimed. */
export interface HandleReservation {
  uid: string;
  createdAt: string;
}

export interface HistoryEntry {
  id: string;
  mangaId: string;
  title: string;
  coverURL: string;
  chapterLabel: string;
  readAt: string;
  /** Minutes spent on this chapter, filled in after the fact once the reader navigates away or
   * unmounts (see ReaderClient.tsx) — absent on entries from before this field existed, or if
   * the update-on-leave call didn't get a chance to run (e.g. the tab was closed outright). */
  readingTimeMinutes?: number;
}

export type CoinTransactionType = "purchase" | "spend" | "reward" | "refund";

/** Which real-money product a transaction represents, for revenue reporting — distinct from
 * `type` (which only says purchase/spend/reward/refund in coin terms). Absent on older,
 * purely coin-denominated entries (tips, chapter unlocks, roulette, streak bonuses spent or
 * earned entirely in coins with no direct NGN charge of their own). */
export type TransactionCategory =
  | "coins"
  | "platinum"
  | "tip"
  | "gift"
  | "chapter_unlock"
  | "episode_unlock"
  | "roulette"
  | "streak"
  | "boost"
  | "resolution"
  | "ads_free"
  | "verification"
  | "referral"
  | "ad_reward"
  | "sticker_pack"
  | "sticker_sale"
  | "flair_pack"
  | "profile_visitor_reveal"
  | "profile_cover_style";

export interface CoinTransaction {
  id: string;
  userId: string;
  type: CoinTransactionType;
  amount: number;
  balanceAfter: number;
  description: string;
  relatedMangaId?: string;
  relatedChapterId?: string;
  category?: TransactionCategory;
  /** Real-money amount in Naira, set only on transactions backed by an actual Paystack charge
   * (coin-pack purchases, Platinum subscriptions) — the finance dashboard's revenue figures
   * sum this field rather than `amount`, which is coin-denominated. */
  amountNGN?: number;
  /** Priced Purchased Coin quantity eligible for new cost-basis accounting (legacy rows retain their old meaning). */
  cashEligibleCoins?: number;
  /** Total Purchased Coins debited by a version-2 spend, including legacy unpriced paid coins. */
  paidCoinsSpent?: number;
  /** Subset of a version-2 spend backed by a verified NGN cost basis. */
  pricedPaidCoinsSpent?: number;
  /** NGN cost basis consumed by a version-2 spend or transferred reward. */
  cashEligibleValueNGN?: number;
  /** Cost-basis accounting schema version. */
  coinAccountingVersion?: number;
  /** Accounting schema for tip transfers; version 2 does not create earnings on receipt. */
  tipAccountingVersion?: number;
  pricedPaidCoinsCredited?: number;
  paidCoinCostBasisNGNCredited?: number;
  transferredPurchasedCoins?: number;
  transferredPricedPurchasedCoins?: number;
  transferredCostBasisNGN?: number;
  /** Exact Purchased Coins credited by a verified coin-pack settlement. */
  paidCoinsCredited?: number;
  /** Exact Phantom Coins credited as pack bonuses or promotions. */
  bonusCoinsCredited?: number;
  /** True only for ledger entries written by trusted server-side settlement routes. */
  serverVerified?: boolean;
  /** Paystack's transaction reference, when this entry came from a real charge. */
  paystackRef?: string;
  createdAt: string;
}

/* ---------------------------- Admin: announcements ---------------------------- */

export type AnnouncementTarget = "everyone" | "platinum" | "oba" | "creators" | "publishers";

export interface Announcement {
  id: string;
  title: string;
  body: string;
  target: AnnouncementTarget;
  deliverInApp: boolean;
  deliverHomeBanner: boolean;
  deliverCriticalModal: boolean;
  /** Device push alongside the in-app notification (respects each user's preference). */
  deliverPush?: boolean;
  /** In-app link the notification, banner and modal open. */
  link?: string | null;
  /** When the banner/modal stops showing. */
  expiresAt?: string | null;
  /** Set when an admin ends a live banner/modal early. */
  endedAt?: string | null;
  pushSent?: number;
  sentBy: string;
  sentByName: string;
  recipientCount: number;
  createdAt: string;
}

/* ---------------------------- Admin: creator payouts ---------------------------- */

export type PayoutStatus = "pending" | "processing" | "paid" | "failed";

export interface EarningsRecord {
  id: string;
  creatorId: string;
  creatorName: string;
  amount: number;
  /** "YYYY-MM" — the earning period this payout row covers. */
  period: string;
  payoutStatus: PayoutStatus;
  paidAt?: string;
  createdAt: string;
  /** Set by app/api/paystack/transfer once this row belongs to a payout run (see lib/payouts.ts). */
  payoutId?: string;
  /** Paystack transfer reference — shown on "Paid" rows in the creator's payout history. */
  paystackReference?: string;
  failureReason?: string;
}

/* ---------------------------- Admin: error logs & bug reports ---------------------------- */

export type ErrorLogStatus = "open" | "resolved";

export interface ErrorLogEntry {
  id: string;
  message: string;
  stack?: string;
  context?: Record<string, unknown>;
  /** Component/page name the error was attributed to, when the caller knows it. */
  component?: string;
  uid?: string;
  status: ErrorLogStatus;
  createdAt: string;
}

export type BugReportStatus = "open" | "in_progress" | "resolved";

export interface BugReport {
  id: string;
  title: string;
  description: string;
  stepsToReproduce?: string;
  expectedBehavior?: string;
  actualBehavior?: string;
  browserInfo: string;
  reportedBy?: string;
  reportedByName?: string;
  status: BugReportStatus;
  /** Technical team's response, shown back to the reporter on their own profile. */
  note?: string;
  createdAt: string;
  updatedAt: string;
}

/** Submitted from the public /contact page's form — never requires a signed-in session, since
 * a locked-out or prospective user is exactly who most needs to reach support. */
export interface ContactMessage {
  id: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  createdAt: string;
}

/* ---------------------------- Sprint 10: beta feedback ---------------------------- */

export type BetaFeedbackType = "bug" | "suggestion" | "compliment";

/** Submitted from the floating Beta Feedback button (any page, signed in or not — see
 * components/layout/BetaFeedback.tsx) and triaged from the admin dashboards' Feedback tab. */
export interface BetaFeedbackEntry {
  id: string;
  type: BetaFeedbackType;
  description: string;
  /** The pathname the reporter was on when they opened the feedback modal. */
  page: string;
  uid: string | null;
  email: string | null;
  createdAt: string;
  resolved: boolean;
}

/* ---------------------------- Verification applications ---------------------------- */

export type VerificationCategory = "Content Creator" | "Writer" | "Artist" | "Musician" | "Brand" | "Other";
export type VerificationApplicationStatus = "pending" | "approved" | "rejected";

/** One per uid (the document id IS the applicant's uid — see lib/verification.ts) — a free
 * creator/publisher request for a verified badge, triaged from the admin dashboard's Verification
 * Applications tab (approveApplication/rejectApplication). */
export interface VerificationApplication {
  originalWorkConfirmed?: boolean;
  eligibilitySnapshot?: { accountAgeDays: number; mediaPosts: number; publishedWorks: number; emailVerified: boolean };
  uid: string;
  displayName: string;
  handle?: string;
  photoURL?: string;
  reason: string;
  links: string[];
  category: VerificationCategory;
  status: VerificationApplicationStatus;
  /** Set only once, the reason shown alongside a "rejected" status. */
  rejectionReason?: string;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  /** Master sprint Part A: applying is free and no longer Platinum-gated, so this was widened
   * from the literal `true` it used to be — it's now recorded purely as context for the reviewing
   * admin rather than as proof the applicant was eligible to apply at all. */
  isPlatinum: boolean;
  policyVersion?: number;
  eligibility?: { createdAt: string; emailVerified: boolean; publicPosts: number; activeDays: number; publishedWorks: number };
}

/* ---------------------------- Admin: maintenance mode ---------------------------- */

export type MaintenanceSystem = "reader" | "auth" | "payments" | "notifications" | "all";
export type MaintenanceRequestStatus = "pending" | "approved" | "rejected";

export interface MaintenanceRequest {
  id: string;
  startTime: string;
  endTime: string;
  reason: string;
  affectedSystems: MaintenanceSystem[];
  status: MaintenanceRequestStatus;
  requestedBy: string;
  requestedByName: string;
  createdAt: string;
}

/** The live maintenance/current document MaintenanceGate subscribes to. */
export interface MaintenanceState {
  isActive: boolean;
  startTime?: string;
  endTime?: string;
  reason?: string;
  affectedSystems?: MaintenanceSystem[];
}

/* ---------------------------- Notifications ---------------------------- */

export enum NotificationType {
  NEW_CHAPTER = "NEW_CHAPTER",
  COMMENT_REPLY = "COMMENT_REPLY",
  COMMENT_LIKE = "COMMENT_LIKE",
  /** Someone liked one of your feed posts — see lib/creatorFeed.ts's likePost(). Distinct from
   * COMMENT_LIKE (liking a comment, not a post); maps to NotificationCategoryPreferences'
   * `postLike` key, which existed as a Settings toggle before this had a real trigger to gate. */
  POST_LIKE = "POST_LIKE",
  POST_REPOST = "POST_REPOST",
  COINS_RECEIVED = "COINS_RECEIVED",
  PLATINUM_EXPIRING = "PLATINUM_EXPIRING",
  PLATINUM_EXPIRED = "PLATINUM_EXPIRED",
  WORK_APPROVED = "WORK_APPROVED",
  WORK_REJECTED = "WORK_REJECTED",
  NEW_FOLLOWER = "NEW_FOLLOWER",
  ANNOUNCEMENT = "ANNOUNCEMENT",
  ROULETTE_REMINDER = "ROULETTE_REMINDER",
  STREAK_WARNING = "STREAK_WARNING",
  ACHIEVEMENT_UNLOCKED = "ACHIEVEMENT_UNLOCKED",
  EARNINGS_MILESTONE = "EARNINGS_MILESTONE",
  BADGE_APPROVED = "BADGE_APPROVED",
  MODERATION_ACTION = "MODERATION_ACTION",
  /** A Sub Admin escalated a group report — sent to every Super Admin so it shows up in their
   * pending approvals (see lib/groupReports.ts's escalateGroupReport). */
  GROUP_REPORT_ESCALATED = "GROUP_REPORT_ESCALATED",
  GROUP_ADDED = "GROUP_ADDED",
  GROUP_MENTION = "GROUP_MENTION",
  OWNERSHIP_TRANSFER_REQUEST = "OWNERSHIP_TRANSFER_REQUEST",
  OWNERSHIP_TRANSFER_ACCEPTED = "OWNERSHIP_TRANSFER_ACCEPTED",
  APPEAL_APPROVED = "APPEAL_APPROVED",
  APPEAL_DENIED = "APPEAL_DENIED",
  RESTRICTION_LIFTED = "RESTRICTION_LIFTED",
  /** Age protection (lib/agePolicy.ts): the result of an admin's adult ID check. */
  AGE_VERIFICATION = "AGE_VERIFICATION",
  /** Finance admins: a card dispute opened, needs a reply, or was resolved (lib/server/handlePaystackDispute.ts). */
  PAYMENT_ISSUE = "PAYMENT_ISSUE",
  PROFILE_VISIT = "PROFILE_VISIT",
  /** Beta feedback: a birthday feature — see lib/birthday.ts. Sent both to the birthday person
   * themselves and to their followers, on the day their `birthday` (MM-DD) matches. */
  BIRTHDAY = "BIRTHDAY",
  /** PART 5 — voice calls (lib/webrtc.ts). Sent to the callee when a call starts ringing, so it
   * shows up in their notification bell even if IncomingCallListener's live query hasn't (yet,
   * or ever, if they weren't signed in on any tab) surfaced the actual full-screen incoming-call
   * UI — a fallback trail, not the primary "phone is ringing" experience. */
  INCOMING_CALL = "INCOMING_CALL",
  /** Group voice calls (lib/groupCalls.ts) — a quiet bell entry for whoever was invited but never
   * picked up, so a call they missed while away is still visible afterwards. */
  MISSED_CALL = "MISSED_CALL",
  /** Beta feedback: "push notifications to devices like WhatsApp" — a push-only heads-up (no bell
   * entry) that a DM/group message arrived while the recipient wasn't caught up; see lib/dms.ts. */
  NEW_MESSAGE = "NEW_MESSAGE",
  /** A series the user follows got a new part (lib/server/shortSeries.ts). */
  NEW_SERIES_PART = "NEW_SERIES_PART",
}

/** Named `AppNotification` (not `Notification`) to avoid colliding with the DOM Notification API. */
export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  actionURL: string;
  imageURL?: string;
  isRead: boolean;
  createdAt: string;
  /** Beta feedback: "Clicking an announcement should show a modal popup of the full announcement
   * and the signed sender." Only set on NotificationType.ANNOUNCEMENT (see sendAnnouncement in
   * lib/admin.ts) — denormalized from Announcement.sentByName so NotificationBell's modal doesn't
   * need a separate lookup. */
  sentByName?: string;
}

/* ---------------------------- Comments & ratings ---------------------------- */

export interface SeriesComment {
  id: string;
  userId: string;
  userName: string;
  userPhotoURL?: string;
  isVerified?: boolean;
  isPlatinum?: boolean;
  /** Denormalized alongside isVerified so components/ui/VerificationBadge.tsx can pick the
   * right tier/color here too, same as everywhere else it renders. */
  isPublisher?: boolean;
  isFounder?: boolean;
  /** 5-tier verification overhaul: denormalized so getVerificationBadge (lib/verification.ts) can
   * pick the right tier here too. `verifiedType` is authoritative going forward (set by an admin
   * via approveApplication); `isPublisher` above is kept only as a fallback for comments written
   * before this field existed — see getVerificationBadge's own fallback logic. */
  verifiedType?: "creator" | "publisher" | null;
  isAdmin?: boolean;
  text: string;
  isSpoiler?: boolean;
  /** Null/absent for a top-level comment; otherwise the id of the comment being replied to. */
  parentId?: string | null;
  /** UIDs who liked this comment — count is `likes.length`. */
  likes: string[];
  createdAt: string;
  isEdited?: boolean;
  editedAt?: string;
  /** Set (with `text` replaced by the UI's placeholder) on a soft delete — the doc itself stays
   * so any replies under it keep a parent to render against. */
  isDeleted?: boolean;
  deletedAt?: string;
}

export interface SeriesRating {
  userId: string;
  rating: number;
  review?: string;
  isSpoiler?: boolean;
  createdAt: string;
  /** Missing Features sprint (Part 5 — reviews): an optional short headline for the written
   * review, shown bold above the body in the Community Reviews list. Absent on a bare star rating
   * with no title, or on any rating saved before this field existed. */
  title?: string;
  /** Denormalized from the author's profile at submit time (same convention as CreatorPost/
   * SeriesComment) so the reviews list never needs a per-review profile lookup. */
  displayName?: string;
  photoURL?: string;
  isVerified?: boolean;
  verifiedType?: string | null;
  /** UIDs who marked this review "Helpful" — count is `helpfulBy.length` (mirrors CreatorPost's
   * `likes`/`likes.length` pattern). `helpfulCount` is kept alongside it as a redundant plain
   * number ONLY because it's what the sprint spec names directly; readers should treat
   * `helpfulBy.length` as the source of truth and `helpfulCount` as a denormalized mirror of it. */
  helpfulBy?: string[];
  helpfulCount?: number;
}

/** Lightweight social-metadata doc keyed by a creator work's own id — the average rating/count
 * rollup submitRating() recomputes each time a new rating comes in. */
export interface SeriesMeta {
  averageRating: number;
  ratingCount: number;
}

/* ---------------------------- Series progress (Missing Features sprint, Part 12) ---------------------------- */

/** `users/{uid}/seriesProgress/{workId}` — separate from the flat lifetime `chaptersRead`
 * counter: this one tracks how far into THIS specific series the reader has gotten, so the
 * Library tab can show a "✓ Completed" badge and the reader can show a one-time celebratory modal
 * the moment they catch up to the latest chapter. */
export interface SeriesProgress {
  chaptersRead: number;
  completed: boolean;
  completedAt?: string;
}

/* ---------------------------- Collections (Missing Features sprint, Part 2) ---------------------------- */

/** A user-curated reading list — `collections/{id}`, alongside (not instead of) the profile's own
 * flat `readingList` array: a work can sit in `readingList` (their overall library) AND in any
 * number of named collections at once. */
export interface Collection {
  id: string;
  uid: string;
  name: string;
  description?: string;
  /** A workId from `workIds` to use as the cover — falls back to the first entry when unset. */
  coverWorkId?: string;
  workIds: string[];
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
}

/* ---------------------------- Reading challenges (Missing Features sprint, Part 7) ---------------------------- */

export type ReadingChallengeType = "monthly_chapters" | "genre_explorer" | "streak" | "custom";

/** `challenges/{uid}/entries/{id}` — a personal reading goal; several can exist at once (this
 * month's auto-created one, plus any custom ones). */
export interface ReadingChallenge {
  id: string;
  uid: string;
  type: ReadingChallengeType;
  target: number;
  current: number;
  /** Human-readable period label, e.g. "October 2026". */
  period: string;
  reward: number;
  completed: boolean;
  completedAt?: string;
  createdAt: string;
}

/* ---------------------------- Stories ---------------------------- */

export interface Story {
  id: string;
  uid: string;
  displayName: string;
  photoURL?: string;
  /** 5-tier verification overhaul: denormalized at story-creation time so StoriesBar's circle
   * username and StoryViewer's header can render getVerificationBadge without a per-story lookup. */
  isFounder?: boolean;
  isAdmin?: boolean;
  isVerified?: boolean;
  verifiedType?: "creator" | "publisher" | null;
  mediaUrl: string;
  mediaType: "image" | "video" | "text";
  textContent?: string;
  backgroundColor?: string;
  /** Beta feedback: "Allow users add stories with captions, exactly like WhatsApp." Only
   * meaningful for image/video stories — a text story's own textContent already serves this
   * purpose. Rendered as a bottom overlay in StoryViewer, truncated with a "Read more" that
   * pauses the story while expanded (same replyFocusedRef-style pause-guard as the reply input). */
  caption?: string;
  /** Milliseconds this segment stays on screen in the viewer — only meaningful for image/text
   * (video plays for its own natural length instead). Defaults to 5000 for those two. */
  duration?: number;
  expiresAt: string;
  viewedBy: string[];
  createdAt: string;
}

/* ---------------------------- Direct messages ---------------------------- */

export interface Conversation {
  id: string;
  /** Absent on every conversation created before groups shipped — always treat as "direct"
   * when missing, never assume it's set. */
  type?: "direct" | "group";
  participants: string[];
  participantNames: Record<string, string>;
  participantPhotos: Record<string, string>;
  lastMessage: string;
  lastMessageAt: string;
  lastSenderId: string;
  /** Read receipts (Platinum) — who has seen the CURRENT lastMessage, kept in step with it: reset
   * to [] every time sendDM writes a new one, appended to by markMessageSeen/markAllMessagesSeen
   * only when the message they're marking turns out to be this same latest one. Denormalized here
   * purely so the conversation-list row can show its ✓/✓✓/✓✓-blue tick without loading that
   * conversation's whole message history just to check one message. */
  lastMessageSeenBy?: string[];
  /** Unread count per participant uid. */
  unreadCounts: Record<string, number>;
  createdAt: string;

  /* ---- Group-only fields (type === "group") ---- */
  name?: string;
  description?: string;
  photoURL?: string;
  /** Uids with admin rights in this group — Make Admin/Remove Member/Delete Group checks read
   * this, not `participants` (every participant, admin or not, is in that array). */
  adminUids?: string[];
  /** Beta feedback: "add member tags to groups so people can be easily identified" — a short label
   * (e.g. "Moderator", "Artist", "Translator") an admin gives a member; shown beside their name in the
   * member list and above their messages. Keyed by uid; absent = no tag. */
  memberTags?: Record<string, string>;
  /** Group verification (lib/groupVerification.ts): a platform admin granted this group the verified badge. */
  verifiedGroup?: boolean;
  /** The uid who created the group — the only one who can delete it outright (see
   * MessagesClient's Delete Group vs. Leave Group distinction). */
  creatorUid?: string;
  /** Beta feedback: "Groups should have invite via link." A random code any current admin can
   * view/copy/regenerate from Group Info — /invite/[code] looks a group up by this field and
   * joins the signed-in visitor. Regenerating invalidates every link already handed out (old
   * codes simply match nothing anymore), the same "reset to revoke" model WhatsApp/Telegram use. */
  inviteCode?: string;
  /** Beta feedback: "Allow us to delete people we no longer chat [with]" — uids who've hidden
   * this conversation from their OWN list via hideConversationForUser() (lib/dms.ts). Never
   * deletes the conversation or its messages for the other participant(s); sendDM() clears this
   * back to empty on the next new message, so the conversation naturally reappears for whoever
   * hid it instead of staying hidden forever once there's new activity. */
  hiddenFor?: string[];

  /* ---- DM overhaul: wallpaper (Platinum-set, seen by everyone) ---- */
  wallpaperUrl?: string;
  wallpaperType?: "color" | "gradient" | "image" | "video";
  wallpaperBlur?: boolean;
  /** uid of the Platinum member who set the current wallpaper — shown as "Wallpaper set by
   * [Name] 💎" in the DM settings panel. */
  wallpaperSetBy?: string;

  /** DM overhaul: private per-viewer nicknames, keyed nicknames[viewerUid][targetUid] — a group
   * has more than one possible "contact" to nickname, so a flat map keyed by viewer alone isn't
   * enough once "Message sender name in group chats" is in scope, not just a 1:1's thread header.
   * nicknames[viewerUid] is only ever written/read by that same viewer, so one person's nickname
   * for someone never leaks to anyone else, including that person themselves. */
  nicknames?: Record<string, Record<string, string>>;

  /** DM overhaul: a chat-specific bubble color override, keyed by the uid it applies to — takes
   * priority over that uid's own users/{uid}.dmPreferences.bubbleColor (their universal default)
   * for messages in THIS conversation only. */
  participantColors?: Record<string, string>;
  /** DM overhaul: the bubble-SHAPE equivalent of participantColors above — the spec for bubble
   * styles only ever describes a universal users/{uid}.dmPreferences.bubbleStyle, but
   * BubbleStylePicker's own "This chat only" toggle needs somewhere real to write when the
   * viewer picks that option, so this mirrors participantColors' shape for consistency. */
  participantBubbleStyles?: Record<string, number>;

  /** DM overhaul: auto-delete messages sent after this is turned on, `duration` after they're
   * sent — see lib/dms.ts's disappearing-message helpers. */
  disappearingMessages?: {
    enabled: boolean;
    /** Milliseconds. */
    duration: number;
  };

  /** DM overhaul: per-participant archive state — archiving only affects your OWN conversation
   * list, the same "private to the viewer" shape as `hiddenFor`/`nicknames` above. A new message
   * un-archives for everyone it was archived for (see sendDM). */
  archivedBy?: Record<string, boolean>;

  /** DM overhaul (DM Settings panel): per-participant mute state — "until" is an ISO timestamp
   * for a timed mute, or the literal string "forever". Purely a private, per-viewer display
   * preference today (this app has no DM push notifications yet to actually suppress — see
   * lib/dms.ts's sendDM, which never calls createNotification for a plain new message); the
   * sidebar dims/mutes the unread indicator for a muted conversation regardless. */
  mutedBy?: Record<string, { until: string | "forever" }>;

  /** Pinned chats: each viewer's own pins (uid -> when pinned); pinned chats sit at the top of
   * that viewer's list, newest pin first. Private to the viewer, like archivedBy. */
  pinnedBy?: Record<string, string>;
  /** Messages pinned to the top of the thread for everyone (max 3; group admins only in groups). */
  pinnedMessages?: PinnedMessage[];
}

export interface PinnedMessage {
  messageId: string;
  preview: string;
  senderName: string;
  pinnedBy: string;
  pinnedAt: string;
}

/** One emoji's worth of reactions on a message — every uid who reacted with that emoji. */
export interface MessageReaction {
  emoji: string;
  uids: string[];
}

/** The message being replied to, denormalized onto the reply so the thread can render a quoted
 * preview without a lookup — kept short and immutable even if the original is later edited. */
export interface MessageReplyTo {
  messageId: string;
  senderName: string;
  preview: string;
}

export type DMMediaType = "image" | "video" | "voice" | "file" | "gif" | "sticker" | "manga" | "post";

export interface DMMessage {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  /** A gift sent in the chat (written only by app/api/gifts/send; `text` is its optional note). */
  gift?: import("@/lib/gifts").GiftStamp;
  createdAt: string;
  isEdited?: boolean;
  editedAt?: string;
  /** Set (with `content` replaced by the UI) when the sender chose "delete for everyone". */
  isDeleted?: boolean;
  deletedAt?: string;
  /** Uids who chose "delete for me" — hidden from their own view only; the message itself, and
   * everyone else's view of it, is untouched. */
  deletedFor?: string[];
  reactions?: MessageReaction[];
  replyTo?: MessageReplyTo;
  /** Beta feedback: "Forwarded message indicator." Set when this message is a forward (of a
   * forward, potentially) — `forwardCount` carries over and increments from the ORIGINAL
   * message's own forwardedFrom.forwardCount (or starts at 1 for a first forward), so a chain of
   * re-forwards keeps counting up instead of resetting. */
  forwardedFrom?: {
    originalSenderName: string;
    originalSenderUid: string;
    forwardCount: number;
    originalConversationId?: string;
  };
  /** Beta feedback: "On join, it should show in grey faded text who joined and how (via link,
   * someone added)." A system message has `senderId: "system"` and no media/reactions of its
   * own — the thread renders it centered and muted instead of as a bubble, same convention
   * WhatsApp/Telegram use for join/leave/rename notices. */
  isSystem?: boolean;

  /* ---- DM overhaul: media messages ---- */
  mediaType?: DMMediaType;
  /** Cloudinary secure_url for image/video/voice/file/sticker; the GIF's own url for `gif`. */
  mediaUrl?: string;
  /** Authenticated Cloudinary assets for newly sent view-once photos/videos. No public URLs. */
  privateMedia?: { publicId: string; resourceType: "image" | "video"; format: string }[];
  /** View-once text (sent from the app): `text` is empty and the words stay server-side until
   * /api/dms/private-text/open releases them under `viewSettings`. */
  privateText?: boolean;
  /** "Keep Message" (disappearing chats only): true while at least one participant has kept this
   * message. A kept message ignores the conversation's disappearing timer — it never expires. */
  isKept?: boolean;
  /** Uids of everyone who kept it; it stays kept until this is empty. */
  keptBy?: string[];
  /** A photo message with SEVERAL images: all of their urls, in order (`mediaUrl` stays the first, so
   * anything that only knows about one image keeps working). Rendered as a 2x2 grid. */
  mediaUrls?: string[];
  /** Voice notes only: ~40 loudness values (12..100) so the bubble can draw the real waveform. */
  mediaWaveform?: number[];
  /** Voice notes and videos only, in seconds. */
  mediaDuration?: number;
  /** File messages only — original filename and byte size, so the bubble can show something
   * more useful than a bare Cloudinary url. */
  mediaFileName?: string;
  mediaSize?: number;
  /** Video/image messages only — Cloudinary poster frame / the media's own natural dimensions,
   * so the bubble can reserve the right aspect ratio before the asset loads. */
  mediaWidth?: number;
  mediaHeight?: number;
  /** "Share Manga"/"Share Post" messages only — enough to render a rich preview card without a
   * lookup; tapping still deep-links via the ids below. */
  sharedMangaId?: string;
  sharedMangaTitle?: string;
  sharedMangaCoverURL?: string;
  sharedPostId?: string;
  sharedPostAuthorName?: string;
  sharedPostPreviewText?: string;
  sharedPostMediaUrl?: string;

  /** DM overhaul: disappearing messages — set at send-time from the conversation's own
   * disappearingMessages setting; a message with no expiresAt never disappears. Orthogonal to
   * `viewSettings` below (that's a per-message, sender-chosen rule triggered by the recipient
   * actually opening it; this is a conversation-wide timer that fires regardless of who's read
   * what). */
  expiresAt?: string;

  /** Read receipts (Platinum-exclusive — see lib/dms.ts's markMessageSeen/markAllMessagesSeen and
   * SendingUserProfile.dmPreferences.sendReadReceipts). Every uid who has actually opened the
   * conversation with this message visible, regardless of the sender's Platinum status — the tier
   * gate lives entirely in what the UI *shows* (blue ticks) and in whether a write happens at all
   * for a non-Platinum sender's message, not in this field's own meaning. */
  seenBy?: { uid: string; seenAt: string }[];

  /** View-once / custom-expiry media & voice notes (Platinum-exclusive, set by the sender at send
   * time via components/messages/ViewSettingsPicker.tsx). Absent entirely on a standard message —
   * see lib/dms.ts's isMessageViewable/recordMessageView for the rules each mode enforces. */
  viewSettings?: {
    mode: "view_once" | "timed" | "multi_view" | "daily";
    /** 'timed' mode only — minutes after FIRST open until it expires for everyone. */
    deleteAfterMinutes?: number;
    /** 'multi_view' mode only — 1-10; the message expires once `viewCount` reaches this. */
    maxViews?: number;
    /** Total opens across every viewer — what 'multi_view' actually counts against, since the
     * rule is "N views total", not "N views per person". */
    viewCount: number;
    firstOpenedAt?: string;
    /** 'timed' mode only — computed once, from firstOpenedAt + deleteAfterMinutes, so the
     * countdown UI never has to redo that arithmetic against a possibly-stale local clock. */
    expiresAt?: string;
    /** Every open, by every viewer — 'daily' mode checks each viewer's own last entry here;
     * 'view_once' checks whether the current viewer has any entry at all. */
    viewedBy?: { uid: string; viewedAt: string }[];
    /** Group chats only — a 'view_once' (or exhausted 'multi_view') message doesn't delete outright
     * the moment ANY one member leaves it having viewed it; it disappears for THAT member alone
     * (this array), while everyone else who hasn't opened it yet still sees it normally. Only once
     * every participant is in here does lib/dms.ts's markViewOnceExpired mark the message itself
     * isDeleted. Absent/unused in 1:1 chats, which still delete for everyone on that same trigger. */
    hiddenFor?: string[];
  };
}

/* ---------------------------- Creator feed ---------------------------- */

export type CreatorPostType = "update" | "preview" | "announcement" | "milestone" | "poll" | "fanart";

/** One option of a poll post — `votedBy` is the source of truth (mirrors CreatorPost.likes),
 * `votes` a denormalized mirror of `votedBy.length` kept in step on every vote. */
export interface PollOption {
  text: string;
  votes: number;
  votedBy: string[];
}
export type EditingApp = "capcut" | "alightmotion" | "aftereffects" | "premiere" | "other";

export interface CreatorPost {
  id: string;
  /** The creator marked this "Made with AI" (lib/aiShorts.ts). Labelled everywhere; AI videos
   * make up the feed's AI Shorts tab. */
  aiGenerated?: boolean;
  /** Content rating (lib/contentRatings.ts); unset is general. */
  maturity?: "general" | "mature" | "explicit";
  /** "pending" until a moderator confirms a mature/explicit rating; explicit stays hidden until then. */
  maturityReview?: "pending" | "approved";
  /** Set when a moderator rated the post; only a moderator can change it afterwards. */
  maturityLockedAt?: string;
  /** Set when a moderator removed the post; hidden from everyone but admins. */
  moderationRemovedAt?: string;
  moderationNote?: string;
  /** Short-video series this post is a part of (lib/shortSeries.ts); set by the server only. */
  seriesId?: string;
  seriesTitle?: string;
  /** Stored part number; readers renumber by position so deleted parts leave no gap. */
  seriesPart?: number;
  uid: string;
  displayName: string;
  photoURL?: string;
  /** Denormalized from the author's profile at post time — powers the "View creator" link
   * without a lookup, since /creator/[handle] is keyed by handle rather than uid. */
  handle?: string;
  /** Plain text, capped at 500 chars at write-time by createPost. */
  content: string;
  /** Beta feedback: hashtags — lowercased `#tag` tokens extracted from `content` at post time
   * (see lib/creatorFeed.ts's extractHashtags/getPostsByHashtag). Absent on posts created before
   * this field existed. */
  hashtags?: string[];
  /** Normalised words and prefixes for feed search (lib/feedSearch.ts). */
  searchTokens?: string[];
  /** Server-maintained: what people searched before opening this video ("Others searched for"). */
  searchedFor?: Record<string, number>;
  type: CreatorPostType;
  /** Up to 4 image URLs (Firebase Storage download URLs). */
  attachments: string[];
  /** UIDs who liked this post — count is `likes.length`. */
  likes: string[];
  commentCount: number;
  /** Incremented once per viewer session the first time a post scrolls into view — powers the
   * creator dashboard's per-post analytics. */
  views?: number;
  /** Badges denormalized onto the post at write-time so the feed can render them without a
   * per-post profile lookup — mirrors the author's profile at the moment they posted. */
  isVerified?: boolean;
  isPlatinum?: boolean;
  isFoundingCreator?: boolean;
  /** Denormalized alongside isVerified so components/ui/VerificationBadge.tsx can pick the
   * right tier/color on this post too, same as everywhere else it renders. */
  isPublisher?: boolean;
  isFounder?: boolean;
  /** 5-tier verification overhaul: see the identical field on SeriesComment above for why
   * `verifiedType` (authoritative) sits alongside the legacy `isPublisher` fallback. */
  verifiedType?: "creator" | "publisher" | null;
  isAdmin?: boolean;
  /** Beta feedback: a birthday feature — "shows in: profile header, comments, feed posts, DMs,
   * search results." Denormalized "MM-DD" (same convention as the other badge fields on this
   * post) so the feed card can compute isBirthdayToday() at render time with no extra lookup —
   * it naturally stops showing the day after, without ever needing to be un-set. */
  authorBirthday?: string | null;
  /** Beta feedback: "Creators should be able to stop people from downloading their videos, pics,
   * or posts by toggling it in profile settings." Denormalized from the author's profile at post
   * time (same convention as isVerified/isPlatinum above) — FeedShareSheet hides its Download
   * button when this is true. */
  disableDownloads?: boolean;
  /** Sound attached via the composer's "Add Sound" flow — all fields denormalized from the
   * chosen Sound at post time so the feed card never needs a per-post sound lookup just to
   * play/display it. Absent entirely on posts with no sound. */
  soundId?: string;
  soundUrl?: string;
  soundTitle?: string;
  soundArtist?: string;
  /** Cover art and Spotify track of a recognised song (see Sound.isSong). */
  soundArt?: string;
  soundSpotifyId?: string;
  soundSource?: SoundSource;
  soundDuration?: number;
  /** Seconds into the selected soundtrack when playback should begin. */
  soundStartSec?: number;
  /** Optional selected soundtrack endpoint; loops back to start after this point. */
  soundEndSec?: number;
  /** Also denormalized at post time (beyond the fields the composer directly needs) so the
   * feed's category filter chip ("African Beats") can filter client-side without a per-post
   * sound lookup. Absent for Spotify-sourced sounds, which don't carry one of our categories. */
  soundCategory?: SoundCategory;
  createdAt: string;

  /* ------------------------- Sprint 9b: video/drafts/boost/For You ------------------------- */

  /** What kind of media this post carries. "images" covers the pre-existing multi-attachment
   * case; "image" is reserved for a single-image post that also carries an `imageResolution`.
   * Older posts predating this field are treated as "none" or "images" (via attachments.length)
   * by readers rather than requiring a migration. */
  mediaType?: "none" | "image" | "images" | "video";
  /** Firebase Storage download URL for the uploaded video. */
  videoUrl?: string;
  /** Poster/thumbnail frame shown before playback starts. */
  videoPosterUrl?: string;
  /** Explicit cover selected in Clip Studio; separate from legacy automatic posters. */
  videoCoverUrl?: string;
  /** Seconds. */
  videoDuration?: number;
  /** Native source short-edge dimensions (used to avoid advertising artificial 4K). */
  videoSourceShortEdge?: number;
  videoResolution?: "480p" | "720p" | "1080p" | "2k" | "4k";
  /** Cloudinary public_id of the uploaded video — only ever persisted on a DRAFT (see saveDraft in
   * lib/creatorFeed.ts), so resuming one still has what createPost needs to derive its
   * saveSoundFromVideo audio URL when it's actually published. Never set on a live/published post. */
  videoPublicId?: string;
  /** Paid AI Shorts series part (docs/paid-episodes.md): its video is private and plays only
   * through signed links from /api/series/{id}; `videoUrl` is gone from the post. Server-owned. */
  paidMedia?: boolean;
  paidCoins?: number;
  /** Set by the series API for the viewer asking: the price now and whether they can watch. */
  paidPrice?: number;
  paidAccess?: "free" | "owner" | "unlocked" | "complimentary" | "locked";
  imageResolution?: "standard" | "hd" | "2k" | "4k";
  /** True while the post is a private draft (not yet published to the feed) — draft documents
   * live under `users/{uid}/drafts/` rather than the top-level `creatorFeed` collection, so a
   * `CreatorPost` with `isDraft: true` is only ever seen by its own author via getDrafts(). */
  isDraft: boolean;
  /** ISO date string, same convention as `createdAt` — set each time saveDraft() writes. */
  draftSavedAt?: string;
  /** Self-reported app the creator used to edit their video, shown as a small badge on the card.
   * `null` (as opposed to omitted) records that the creator was explicitly asked and chose not
   * to disclose one, vs. `undefined` for posts predating this field entirely. */
  editingApp?: EditingApp | null;
  /** 0 = not boosted. 1/2/3 = boost tier purchased with coins — see BOOST_TIERS in creatorFeed.ts. */
  boostLevel: 0 | 1 | 2 | 3;
  /** Set at publish time (lib/feedAlgorithm.ts): whether the author had been posting consistently enough for
   * their verification tier to earn reach outside their followers. Absent on posts that predate it. */
  reachConsistent?: boolean;
  /** ISO date string, same convention as `createdAt`. */
  boostExpiresAt?: string;
  /** Computed ranking score powering the For You feed — see calculateForYouScore(). */
  forYouScore: number;
  /** Distinct-viewer count, incremented via incrementViewCount() (a superset of the older
   * `views` field, which only counted the pre-video-era "scrolled into view" event). */
  viewCount: number;
  /** Cumulative seconds watched across all viewers, incremented via trackWatchTime(). */
  watchTime: number;
  /** Whether this post's author's role permits it to appear in the algorithmic For You feed at
   * all (independent of its score) — set at createPost() time from the author's role. */
  forYouEligible: boolean;

  /* ------------------------- TikTok Feed Overhaul: extra ranking signals ------------------------- */

  /** Distinct view-sessions that played past 80% of the video, via trackVideoCompleted(). */
  completedViews?: number;
  /** Times a video looped back to the start while still in view, via trackVideoReplay(). */
  replayCount?: number;
  /** Times a viewer tapped through to the author's profile from this post, via trackProfileVisit().
   * Sprint "Polish-2" Part 8 renamed this field (from `profileVisits`) to match the spec's
   * calculateForYouScore signature exactly — toPost() in lib/creatorFeed.ts still reads the older
   * `profileVisits` key on any pre-existing post doc that predates the rename, so no engagement
   * data already accumulated under the old name is lost. */
  profileVisitsFromPost?: number;
  /** Times this post was shared (any share sheet option), via trackShare(). */
  shareCount?: number;
  /** Server-maintained (app/api/feed/repost): how many people reposted this into their followers' feeds. */
  repostCount?: number;
  /** Times this post was bookmarked (Saved Posts) and still saved — incremented by savePost(),
   * decremented by unsavePost(). Sprint "Polish-2" Part 8. */
  bookmarkCount?: number;
  /** Missing Features sprint, Part 8: total coins tipped on this specific post (not the same as
   * the author's overall tip earnings, which also include tips from their series pages/profile).
   * Bumped server-side, inside the same transaction as the tip itself — see
   * app/api/tip-creator/route.ts. */
  tipCount?: number;
  /** Total coins of gifts sent on this post (lib/gifts.ts), bumped by app/api/gifts/send. */
  giftCoins?: number;

  /* ------------------------- Missing Features sprint, Part 9: polls ------------------------- */

  /** Only set on `type: "poll"` posts — the question itself is `content` above. */
  options?: PollOption[];
  /** ISO date string — absent means "no expiry". Past this, the poll shows final results only. */
  expiresAt?: string;

  /* ------------------------- Missing Features sprint, Part 13: fan art ------------------------- */

  /** Only set on `type: "fanart"` posts — the series this fan art is tagged to. */
  taggedSeriesId?: string;
  taggedSeriesTitle?: string;
  /** Set by the tagged series' creator via "Feature this fan art" — shows a ⭐ badge and sorts to
   * the top of that series' Fan Art tab. */
  isFeaturedFanArt?: boolean;
  /** Duet or Stitch: the post this one remixes (TikTok-style), shown as "Duet with @handle". */
  remixOf?: RemixOf;
  /** The comment the author pinned to the top of the thread. */
  pinnedCommentId?: string | null;
}

/* ---------------------------- Feed post comments ---------------------------- */

/** `creatorFeed/{postId}/comments/{commentId}` — threaded comments on a feed post, same
 * top-level-plus-one-reply-level shape as SeriesComment (see components/social/CommentSection.tsx
 * for the pattern this mirrors), rendered by the TikTok-style comment sheet. */
/** A voice note, GIF or sticker attached to a feed comment (TikTok-style). Text is optional when present. */
export interface RemixOf {
  type: "duet" | "stitch";
  postId: string;
  uid: string;
  handle?: string | null;
}

export interface FeedCommentMedia {
  kind: "voice" | "gif" | "sticker";
  url: string;
  /** Voice notes: length in seconds and a coarse waveform for the player. */
  seconds?: number;
  waveform?: number[];
  /** GIFs: intrinsic size, so the comment list doesn't jump while it loads. */
  width?: number;
  height?: number;
}

export interface FeedComment {
  id: string;
  uid: string;
  displayName: string;
  photoURL?: string;
  isVerified?: boolean;
  /** Beta feedback: "verification badges and platinum star should show beside users... even in
   * comments section" — denormalized at comment-creation time the same way isVerified already
   * was, so FeedCommentSheet's CommentRow can render it with no per-comment profile lookup. */
  isPlatinum?: boolean;
  /** Denormalized alongside isVerified so components/ui/VerificationBadge.tsx can pick the
   * right tier/color here too, same as everywhere else it renders. */
  isPublisher?: boolean;
  isFounder?: boolean;
  /** 5-tier verification overhaul: see the identical field on SeriesComment above for why
   * `verifiedType` (authoritative) sits alongside the legacy `isPublisher` fallback. */
  verifiedType?: "creator" | "publisher" | null;
  isAdmin?: boolean;
  text: string;
  media?: FeedCommentMedia;
  /** Null/absent for a top-level comment; otherwise the id of the comment being replied to. */
  parentId?: string | null;
  /** UIDs who liked this comment — count is `likes.length`. */
  likes: string[];
  createdAt: string;
  isDeleted?: boolean;
  deletedAt?: string;
  /** A gift sent from the comment sheet (written only by app/api/gifts/send). */
  gift?: import("@/lib/gifts").GiftStamp;
}

/* ---------------------------- Sprint 9e: blocking ---------------------------- */

/** `users/{uid}/blocked/{targetUid}` — one doc per blocked account. */
export interface BlockedUser {
  targetUid: string;
  blockedAt: string;
}

/* ---------------------------- Sprint 9e: reading activity ---------------------------- */

/** `users/{uid}/readingActivity` — one live document per user (fixed doc id, same
 * one-record-per-user pattern as Sprint 9d's `nowPlaying`/`spotifyAuth`), overwritten on every
 * chapter load rather than appended to, so a single onSnapshot always reflects the latest page. */
export interface ReadingActivity {
  seriesId: string;
  seriesTitle: string;
  chapterId: string;
  chapterTitle: string;
  coverImage: string;
  isReading: boolean;
  startedAt: string;
  lastUpdatedAt: string;
}

/* ---------------------------- Sprint 9d: Spotify integration ---------------------------- */

/** `users/{uid}/spotifyAuth` — the real Authorization Code OAuth grant, server-refreshed via
 * lib/spotify.ts's getSpotifyAuth(). Never read directly by any UI component; always go through
 * getSpotifyAuth()/getCurrentlyPlaying() etc. so the expiry-check-and-refresh logic runs. */
export interface SpotifyAuth {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms. */
  expiresAt: number;
  connectedAt: string;
  spotifyUserId: string;
  /** Spotify's own display name for the account, fetched once at connect time — what the
   * Settings tab actually shows as "connected as ...", since `spotifyUserId` is often an opaque
   * id rather than a human-readable handle. */
  spotifyDisplayName?: string;
}

/** `users/{uid}/nowPlaying` — one document per user, overwritten on every sync tick by
 * updateNowPlaying() rather than appended to, so a single onSnapshot listener is always reading
 * the latest state. The two states (currently playing vs. last played) are mutually exclusive:
 * `isPlaying: true` rows carry `trackName`/`artistName`/etc.; `isPlaying: false` rows carry the
 * `last*`-prefixed fields instead. */
export interface NowPlaying {
  isPlaying: boolean;
  trackName?: string;
  artistName?: string;
  albumArt?: string;
  trackUrl?: string;
  previewUrl?: string | null;
  progressMs?: number;
  durationMs?: number;
  /** Milliseconds since epoch when Spotify state was retrieved (for clock and stale-state hints). */
  syncedAtMs?: number;
  lastTrackName?: string;
  lastArtistName?: string;
  lastAlbumArt?: string;
  lastTrackUrl?: string;
  lastPlayedAt?: string;
  updatedAt?: string;
}

/** `listenSessions/{hostUid}` — a lightweight, ephemeral "Listen Along" room keyed by whoever is
 * hosting; listeners join/leave via arrayUnion/arrayRemove on `listeners` rather than each
 * getting their own subdocument, since the only thing anyone needs is the current roster. */
export interface ListenSession {
  hostUid: string;
  listeners: string[];
  previewUrl: string;
  trackName: string;
  startedAt: string;
}

/* ---------------------------- Sounds ---------------------------- */

/** Legacy field kept only so old posts' already-denormalized `soundCategory` (from the seeded
 * library, since removed — see BUGS_FIXED.md/git history for scripts/seed-sounds.js) still
 * type-checks; nothing writes a new value into it anymore. */
export type SoundCategory = "African Beats" | "Manga Vibes" | "Intense" | "Romantic" | "Chill" | "Epic";

/** Beta feedback: "Clean up the sound library and build creator-driven sound uploads." Replaces
 * the old curated/seeded library entirely — every sound now comes from a creator, either as the
 * extracted audio of their own video post ("video_upload") or a file they uploaded directly to
 * the shared library ("direct_upload"). */
export type SoundSource = "video_upload" | "direct_upload";

export interface Sound {
  id: string;
  title: string;
  /** Lowercased mirror of `title`, kept in sync on every write — powers searchSounds' client-side
   * substring search (Firestore has no native "contains" query), same convention as
   * UserProfile.displayNameLower. */
  titleLower: string;
  /** Seconds — null until a viewer's own <audio> element first reports it (see
   * lib/sounds.ts's setSoundDuration), since neither upload path probes it server-side. */
  duration: number | null;
  url: string;
  /** Cloudinary public_id for this file, needed to delete it (see deleteCreatorSound in
   * lib/sounds.ts) — only ever set on source:"direct_upload" (a video_upload sound has no
   * Cloudinary asset of its own; it's a transformed URL onto the POST's own video). */
  publicId?: string;
  source: SoundSource;
  usageCount: number;
  /** Every sound has an owner now — whoever uploaded the file, or whoever posted the video this
   * sound's audio was extracted from. */
  uploadedBy: string;
  uploaderName: string;
  uploaderHandle: string;
  /** Always true today (there's no private/unlisted sound concept yet) — kept as an explicit field
   * rather than assumed so a future "private sound" toggle doesn't need a schema migration. */
  isPublic: boolean;
  /** source:"video_upload" only — the video this sound's audio came from, and which feed post
   * carries it, so SoundPicker's "From Videos" tab can link back to the original post. */
  originalVideoUrl?: string;
  videoPublicId?: string;
  postId?: string;
  createdAt: string;
  /** Set by the server (lib/server/soundIdentify.ts) once the audio is recognised as a released
   * song: the sound is then named after the song and every video using it is filed here. */
  isSong?: boolean;
  artist?: string;
  album?: string;
  albumArt?: string;
  isrc?: string;
  spotifyTrackId?: string;
  spotifyUrl?: string;
  recognition?: { status: "matched" | "none" | "skipped" | "error"; provider?: string; at: string };
}

/* ---------------------------- PART 6: Sticker packs ---------------------------- */

export type StickerPackStatus = "pending" | "approved" | "rejected";

export interface StickerPack {
  id: string;
  name: string;
  description: string;
  artist: string;
  coverStickerUrl: string;
  /** Exactly 3 (or fewer, for a creator pack with under 3 stickers) preview thumbnails shown on
   * the Sticker Store's pack card, before the full pack is opened/owned. */
  previewUrls: string[];
  stickerCount: number;
  /** 0 = free; otherwise the coin price. */
  price: number;
  isOfficial: boolean;
  createdAt: string;
  downloads: number;
  /** Creator-submitted packs only (absent on official packs) — set by CreatorStickerPacksTab's
   * upload flow, reviewed via the admin Sticker Packs queue. */
  creatorUid?: string;
  creatorName?: string;
  status?: StickerPackStatus;
}

export interface StickerItem {
  id: string;
  url: string;
  keywords: string[];
  order: number;
}

/* ---------------------------- Offline reading ---------------------------- */

export interface DownloadedChapterMeta {
  chapterId: string;
  mangaId: string;
  mangaTitle: string;
  coverURL: string;
  chapterLabel: string;
  pageCount: number;
  /** Approximate total size in bytes of every stored page blob. */
  sizeBytes: number;
  downloadedAt: string;
  /** "prose" for a text chapter (stored whole, pageCount 0); absent for image pages. */
  kind?: "pages" | "prose";
}

/* ---------------------------- Reports ---------------------------- */

export type ReportTargetType = "comment" | "chapter" | "series" | "user" | "dm" | "post";
export type ReportReason =
  | "spam"
  | "harassment"
  | "inappropriate"
  | "copyright"
  | "underage"
  /** Content-ratings moderation (lib/contentRatings.ts): the post needs a higher age rating. */
  | "wrong_rating"
  | "other";
export type ReportStatus = "pending" | "resolved" | "actioned";
export type ModerationAction = "warn" | "suspend7" | "ban" | "delete_content";

export interface Report {
  id: string;
  reporterId: string;
  reporterName: string;
  targetType: ReportTargetType;
  targetId: string;
  /** The uid of the person being reported, when known — lets moderation actions target them. */
  targetUserId?: string;
  reason: ReportReason;
  details?: string;
  status: ReportStatus;
  actionTaken?: ModerationAction;
  createdAt: string;
  /** Whether the REPORTER (not the person being reported) is Platinum — Sprint 9e's Platinum
   * perk tags their reports "💎 Priority" in the admin review queue. Backend-only signal; never
   * shown to the reporter themselves. */
  reporterIsPlatinum?: boolean;
}

/* ---------------------------- Ban appeals ---------------------------- */

export type AppealStatus = "pending" | "approved" | "denied";

/** `appeals/{uid}` — a banned account's appeal, submitted from /banned. One per uid; a fresh
 * submission overwrites the previous one rather than piling up documents. */
export interface Appeal {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  /** What the appellant wrote, explaining why they should be reinstated. */
  reason: string;
  /** The original moderation reason their account was banned for, snapshotted at submission
   * time so the admin table doesn't need a second profile lookup. */
  banReason?: string;
  status: AppealStatus;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

/* ---------------------------- Creator payouts (bank details, payout runs) ---------------------------- */

/** Saved at users/{uid}/payoutDetails/bank — written ONLY by app/api/paystack/create-recipient
 * (never from the client), so `verified`/`accountName` always reflect what Paystack itself
 * resolved for the account number, not something a user typed. */
export interface PayoutDetails {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  /** The name Paystack resolved for this account — shown to the creator as "✓ NAME". */
  accountName: string;
  /** Paystack transfer-recipient code (RCP_...) that payouts are sent to. */
  recipientCode: string;
  verified: true;
  updatedAt: string;
}

/* ---------------------------- Creator ledger + payout runs ---------------------------- */
/* All money is integer kobo (₦1 = 100). See lib/server/creatorLedger.ts and lib/server/payoutRuns.ts. */

export type LedgerEntryType =
  | "chapter_unlock" | "episode_unlock" | "tip" | "gift" | "sticker_sale" | "flair_pack_sale" | "platinum_pool" | "platinum_credit" | "adjustment" | "clawback"
  | "payout" | "payout_returned" | "payout_direct";

export interface CreatorBalanceDoc {
  uid: string;
  availableKobo: number;
  reservedKobo: number;
  /** Earned but still inside the hold period (EARNINGS_HOLD_DAYS); not payable yet. */
  pendingKobo?: number;
  lifetimeEarnedKobo: number;
  lifetimePaidOutKobo: number;
  updatedAt?: string;
}

export interface CreatorLedgerEntry {
  id: string;
  uid: string;
  type: LedgerEntryType;
  amountKobo: number;
  period: string;
  description: string;
  refs?: Record<string, string | number | boolean | null>;
  createdAt: string;
  /** Earnings only: still inside the hold, and when it becomes payable. */
  pending?: boolean;
  maturesAt?: string;
}

export type PayoutRunStatus =
  | "preparing"
  | "pending_approval"
  | "rejected"
  | "cancelled"
  | "sending"
  | "processing"
  | "completed"
  | "completed_with_failures";

export type PayoutLineStatus = "reserved" | "released" | "processing" | "paid" | "failed" | "reversed";

export interface PayoutLine {
  uid: string;
  displayName: string;
  handle?: string;
  photoURL?: string;
  amountKobo: number;
  bankName?: string;
  accountLast4?: string;
  accountName?: string;
  status: PayoutLineStatus;
  transferReference: string;
  transferCode?: string;
  failureReason?: string;
  returnCount?: number;
  sentAt?: string;
  paidAt?: string;
  updatedAt?: string;
}

export interface PayoutHold {
  uid: string;
  displayName: string;
  availableKobo: number;
  reason: string;
}

export interface PayoutRun {
  id: string;
  status: PayoutRunStatus;
  preparedBy: string;
  preparedByName?: string;
  preparedAt: string;
  notes?: string;
  lines: PayoutLine[];
  totalKobo: number;
  creatorCount: number;
  estimatedFeesKobo: number;
  minimumPayoutKobo: number;
  /** Owed money that could not be included, and why (no bank account, account hold). */
  held: PayoutHold[];
  belowMinimumCount: number;
  belowMinimumKobo: number;
  warnings?: string[];
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: string;
  decidedBy?: string;
  decisionNote?: string;
  decidedAt?: string;
  lastError?: string;
  reviewRequired?: string;
  updatedAt: string;
}

export interface LedgerAdjustment {
  id: string;
  uid: string;
  displayName?: string;
  amountKobo: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  proposedBy: string;
  proposedByName?: string;
  proposedAt: string;
  decidedBy?: string;
  decidedByName?: string;
  decidedAt?: string;
  decisionNote?: string;
}

/* ---------------------------- Legacy payout runs (read-only history) ---------------------------- */
/* The pre-ledger `payouts/{YYYY-MM}` documents. Nothing writes these any more. */

export type LegacyPayoutRunStatus =
  | "draft"
  | "pending_approval"
  | "changes_requested"
  | "approved"
  | "processing"
  | "completed"
  | "failed";

export type LegacyPayoutLineStatus = "pending" | "processing" | "paid" | "failed" | "skipped";

/** One creator's row inside a PayoutRun: the full earnings breakdown, the accountant's manual
 * adjustment, the resulting final amount, and (once a transfer starts) its Paystack outcome. */
export interface LegacyCreatorPayoutLine {
  uid: string;
  displayName: string;
  handle?: string;
  photoURL?: string;
  coinUnlocksNGN: number;
  adRevenueNGN: number;
  platinumShareNGN: number;
  tipsNGN: number;
  totalNetNGN: number;
  /** Signed: accountant can add (+) or deduct (-), always with a reason. */
  adjustmentNGN: number;
  adjustmentReason?: string;
  finalPayoutNGN: number;
  /** Revenue before the platform's cut — platform fee for the row is grossNGN - totalNetNGN. */
  grossNGN: number;
  hasBankDetails: boolean;
  bankName?: string;
  /** Last 4 digits only — the full account number is never copied into a payout run. */
  accountLast4?: string;
  accountName?: string;
  status: LegacyPayoutLineStatus;
  paystackReference?: string;
  transferCode?: string;
  failureReason?: string;
  paidAt?: string;
}

export interface LegacyPayoutRun {
  id: string;
  /** "YYYY-MM" */
  period: string;
  periodStart: string;
  periodEnd: string;
  createdBy: string;
  createdByName?: string;
  status: LegacyPayoutRunStatus;
  /** Only creators who will actually be paid (bank details on file and amount > 0). */
  totalCreators: number;
  totalAmountNGN: number;
  platformFeeNGN: number;
  creators: LegacyCreatorPayoutLine[];
  accountantNotes?: string;
  /** Super Admin's note when sending a run back with "Request Changes". */
  reviewNotes?: string;
  submittedAt?: string;
  approvedBy?: string;
  approvedAt?: string;
  paystackBatchId?: string;
  failedCount?: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

/* ---------------------------- Group voice calls ---------------------------- */

export type GroupCallStatus = "ringing" | "active" | "ended";
export type CallParticipantStatus = "invited" | "joined" | "declined" | "left";

export interface CallParticipant {
  uid: string;
  displayName: string;
  photoURL?: string;
  status: CallParticipantStatus;
  joinedAt?: string;
  leftAt?: string;
  isMuted: boolean;
}

/** `groupCalls/{callId}` — one LiveKit SFU call inside a group conversation (see
 * lib/livekitGroupCall.ts); Firestore only tracks who's ringing/joined/left. */
export interface GroupCall {
  callId: string;
  conversationId: string;
  /** Group name at the time the call started — shown on the incoming-call screen and in history. */
  conversationName?: string;
  initiatorUid: string;
  status: GroupCallStatus;
  /** Only the people who were invited or joined — at most `maxParticipants` entries. */
  participants: Record<string, CallParticipant>;
  /** Every member of the conversation when the call started. Exists only so security rules (and
   * the live queries) can prove a reader is allowed to see the call: `participants` is a map, and
   * Firestore can't prove a query against a map key. */
  participantUids: string[];
  maxParticipants: number;
  startedAt: string;
  /** When a second person first joined — call duration is measured from here, not from ringing. */
  activeAt?: string;
  /** Bumped every ~30s by every joined client; a call whose heartbeat has stopped (everyone's
   * browser crashed / lost network) is treated as over instead of showing "in progress" forever. */
  heartbeatAt?: string;
  endedAt?: string;
  /** Seconds. */
  duration?: number;
}

/* ---------------------------- Group chat reports ---------------------------- */

export type GroupReportReason = "spam" | "harassment" | "inappropriate" | "underage" | "other";
export type GroupReportStatus = "pending" | "under_review" | "escalated" | "resolved";

/** One captured message, snapshotted at report time — kept alongside the report itself rather
 * than a live reference, since the messages a report is ABOUT should read the same during review
 * even if the group's conversation moves on or those messages later disappear/get edited. */
export interface ReportedMessageSnapshot {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  createdAt: string;
}

/** `groupReports/{reportId}` — a member's report of an entire group (not one message), reviewed
 * by Sub/Super Admins. Sub Admins can temp-ban or escalate; only a Super Admin can perma-ban a
 * group's members or delete the group outright. See components/messages/ReportGroupModal.tsx
 * (submission) and components/admin/AdminGroupReportsTab.tsx (triage). */
export interface GroupReport {
  id: string;
  groupId: string;
  groupName: string;
  groupPhotoURL?: string;
  reportedBy: string;
  reportedByName: string;
  reason: GroupReportReason;
  description: string;
  last15Messages: ReportedMessageSnapshot[];
  status: GroupReportStatus;
  /** Set when a Sub Admin escalates — their own note explaining why, shown to the Super Admin
   * alongside the original report. */
  escalationNote?: string;
  escalatedBy?: string;
  escalatedAt?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  /** What actually happened when this was resolved/escalated — shown in the admin tab's history. */
  resolution?: "dismissed" | "temp_banned" | "perma_banned" | "group_deleted";
  createdAt: string;
}

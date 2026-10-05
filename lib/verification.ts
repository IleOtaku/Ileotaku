import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import { db } from "./firebase";
import { logError } from "./errorLogger";
import { updateUserPrefs } from "./firestore";
import { createNotification } from "./notifications";
import {
  NotificationType,
  type VerificationApplication,
  type VerificationCategory,
} from "@/types";

const APPLICATIONS = "verificationApplications";

/* ---------------------------- Badge hierarchy ---------------------------- */

export type VerificationTier = "founder" | "admin" | "publisher" | "creator" | "verified";

export interface VerificationBadgeInfo {
  color: string;
  label: string;
  tier: VerificationTier;
}

/** 5-tier verification badge overhaul. Priority order — a user shows at most ONE badge, the
 * highest tier they qualify for:
 *   1. Founder (gold #d4a843)   — isFounder:true. Set manually, never through the apply flow.
 *   2. Admin   (platinum #9ecfef) — isAdmin:true (and not already caught by Founder above).
 *   3. Publisher (purple #a855f7) — isVerified:true && verifiedType:"publisher".
 *   4. Creator (blue #3b82f6)     — isVerified:true && verifiedType:"creator".
 *   5. General (white #ffffff)    — isVerified:true with no verifiedType.
 * Founder and Admin are independent of `isVerified` — they show even if that flag is false,
 * matching how those two are granted (manually / via the admin role, not the apply-and-review
 * flow the other three go through).
 *
 * `isPublisher` is accepted as a legacy fallback for comments/posts denormalized before
 * `verifiedType` existed (see SeriesComment/FeedComment/CreatorPost's own doc comments) — treated
 * as `verifiedType: "publisher"` only when `verifiedType` itself is absent, so old documents
 * don't need a backfill migration to keep showing the right color.
 */
const TIER_INFO: Record<VerificationTier, { color: string; label: string }> = {
  founder: { color: "#d4a843", label: "Founder" },
  admin: { color: "#9ecfef", label: "Admin" },
  publisher: { color: "#a855f7", label: "Verified Publisher" },
  creator: { color: "#3b82f6", label: "Verified Creator" },
  verified: { color: "#ffffff", label: "Verified Member" },
};

/** The tier→color/label half of getVerificationBadge, factored out so a surface that only has a
 * bare tier string (not the full isFounder/isAdmin/isVerified/verifiedType shape) can still
 * render the right badge — see tierToBadgeUser's doc comment for why that's needed at all. */
function getBadgeForTier(tier: VerificationTier | null | undefined): VerificationBadgeInfo | null {
  if (!tier) return null;
  const info = TIER_INFO[tier];
  return info ? { ...info, tier } : null;
}

/**
 * True when a paid "white" verification has lapsed.
 *
 * Master sprint Part A: ONLY the white badge can expire. It's the one that's sold (₦1,000 or 100
 * coins for 30 days), so it's the one that needs renewing. Creator and Publisher badges are now
 * free and admin-granted, and therefore permanent — the previous version expired those too (they
 * used to be ₦1,500/₦2,000 monthly subscriptions), which is exactly the billing this sprint
 * removes. Founder/Admin badges are intrinsic and never lapse; Platinum members hold the white
 * badge for as long as they're Platinum, with no expiry of its own.
 */
export function isWhiteVerificationExpired(user: {
  verifiedType?: string | null;
  isPlatinum?: boolean;
  isPublisher?: boolean;
  isFounder?: boolean;
  isAdmin?: boolean;
  verificationExpiresAt?: string | null;
}): boolean {
  if (!user.verificationExpiresAt) return false;
  if (user.isFounder || user.isAdmin) return false;
  // A creator/publisher badge is permanent now — never lapse one, even if a stale
  // verificationExpiresAt is still sitting on the profile from the old monthly-billing model.
  if (user.verifiedType === "creator" || user.verifiedType === "publisher") return false;
  if (user.isPlatinum || user.isPublisher) return false;
  const expires = new Date(user.verificationExpiresAt).getTime();
  return Number.isFinite(expires) && expires <= Date.now();
}

/** Runs on every load of the signed-in user's own profile (see hooks/useAuth.ts): if their white
 * verification has lapsed, flips isVerified off. Only ever writes their OWN document, which is
 * all firestore.rules allows a client to do — other people's lapsed badges are hidden at render
 * time by getVerificationBadge below instead. Returns true if it changed anything. */
export async function enforceVerificationExpiry(
  uid: string,
  profile: Parameters<typeof isWhiteVerificationExpired>[0] & { isVerified?: boolean }
): Promise<boolean> {
  if (!profile.isVerified || !isWhiteVerificationExpired(profile)) return false;
  try {
    await updateDoc(doc(db, "users", uid), { isVerified: false });
    return true;
  } catch (error) {
    await logError(error, { operation: "verification.enforceVerificationExpiry", uid });
    return false;
  }
}

/* ---------------------------- Creator/Publisher eligibility ---------------------------- */

// Master sprint Part A: the automatic eligibility gates are GONE. There used to be four hard
// requirements an account had to clear before it could even submit an application —
// VERIFICATION_REQUIREMENTS (30 days old, 500 followers, 25 posts, posted in 3 of the last 4
// weeks) plus evaluateVerificationRequirements() to score them and a checklist UI to display
// them. Admins now decide manually from the application itself, so anyone may apply and the
// decision is entirely a human one.

/** Hourly Platinum (lib/payments.ts) is the one Platinum that ends on its own: when its window has
 * run out, the owner's own load flips isPlatinum back off. Monthly/annual plans, admins and
 * founders are deliberately left alone. Returns true if it changed anything. */
export async function enforcePlatinumExpiry(
  uid: string,
  profile: { isPlatinum?: boolean; platinumTier?: string; platinumUntil?: string; isAdmin?: boolean; isFounder?: boolean }
): Promise<boolean> {
  if (!profile.isPlatinum || profile.platinumTier !== "hourly" || profile.isAdmin || profile.isFounder) return false;
  const until = profile.platinumUntil ? new Date(profile.platinumUntil).getTime() : NaN;
  if (!Number.isFinite(until) || until > Date.now()) return false;
  try {
    await updateDoc(doc(db, "users", uid), { isPlatinum: false });
    return true;
  } catch (error) {
    await logError(error, { operation: "verification.enforcePlatinumExpiry", uid });
    return false;
  }
}

export function getVerificationBadge(user: {
  isFounder?: boolean;
  isAdmin?: boolean;
  verifiedType?: string | null;
  isVerified?: boolean;
  /** Legacy fallback only — see doc comment above. */
  isPublisher?: boolean;
  isPlatinum?: boolean;
  verificationExpiresAt?: string | null;
}): VerificationBadgeInfo | null {
  if (user.isFounder) return getBadgeForTier("founder");
  if (user.isAdmin) return getBadgeForTier("admin");
  if (isWhiteVerificationExpired(user)) return null;

  const effectiveType = user.verifiedType ?? (user.isPublisher ? "publisher" : undefined);
  if (user.isVerified && effectiveType === "publisher") return getBadgeForTier("publisher");
  if (user.isVerified && effectiveType === "creator") return getBadgeForTier("creator");
  if (user.isVerified) return getBadgeForTier("verified");
  return null;
}

/** Collapses a user's raw badge fields down to the single tier string denormalized onto
 * publishedSeries as `authorVerifiedType` (beta feedback: manga search results were showing a
 * white "General" badge for every creator regardless of their real tier, because the only thing
 * ever denormalized was a bare `authorVerified` boolean). */
export function computeVerifiedType(user: {
  isFounder?: boolean;
  isAdmin?: boolean;
  verifiedType?: string | null;
  isVerified?: boolean;
  isPublisher?: boolean;
}): VerificationTier | null {
  return getVerificationBadge(user)?.tier ?? null;
}

/**
 * The inverse of computeVerifiedType — reconstructs a VerificationBadge-compatible object from
 * just a denormalized tier string. A surface holding only publishedSeries' `authorVerifiedType`
 * snapshot (not the creator's live isFounder/isAdmin/isVerified/verifiedType fields) still needs
 * to render through the one shared <VerificationBadge> component rather than growing a second,
 * parallel badge-rendering path — this bridges that gap.
 */
export function tierToBadgeUser(
  tier: VerificationTier | null | undefined
): { isFounder?: boolean; isAdmin?: boolean; isVerified?: boolean; verifiedType?: string | null } | null {
  switch (tier) {
    case "founder":
      return { isFounder: true };
    case "admin":
      return { isAdmin: true };
    case "publisher":
      return { isVerified: true, verifiedType: "publisher" };
    case "creator":
      return { isVerified: true, verifiedType: "creator" };
    case "verified":
      return { isVerified: true, verifiedType: null };
    default:
      return null;
  }
}

/* ---------------------------- Applications ---------------------------- */

function applicationRef(uid: string) {
  return doc(db, APPLICATIONS, uid);
}

export interface SubmitVerificationInput {
  displayName: string;
  handle?: string;
  photoURL?: string;
  reason: string;
  links: string[];
  category: VerificationCategory;
}

/**
 * Submits (or re-submits) a free Creator/Publisher verification application.
 *
 * Master sprint Part A: applying is no longer Platinum-gated and no longer costs anything — the
 * old version could only be called by a Platinum member, enforced both here and in
 * firestore.rules. `isPlatinum` is still recorded on the application, but now purely as context
 * for the reviewing admin rather than as an entry requirement.
 *
 * Overwrites any previous application (e.g. a reapply after rejection) with a fresh "pending" one,
 * same uid-keyed document.
 */
export async function submitVerificationApplication(
  uid: string,
  data: SubmitVerificationInput & { isPlatinum?: boolean }
): Promise<void> {
  try {
    const application: VerificationApplication = {
      uid,
      displayName: data.displayName,
      ...(data.handle ? { handle: data.handle } : {}),
      ...(data.photoURL ? { photoURL: data.photoURL } : {}),
      reason: data.reason.trim(),
      links: data.links.filter((l) => l.trim().length > 0).slice(0, 3),
      category: data.category,
      status: "pending",
      submittedAt: new Date().toISOString(),
      isPlatinum: data.isPlatinum === true,
    };
    await setDoc(applicationRef(uid), application);
  } catch (error) {
    await logError(error, { operation: "verification.submitVerificationApplication", uid });
    throw error;
  }
}

export async function getVerificationApplication(uid: string): Promise<VerificationApplication | null> {
  const snap = await getDoc(applicationRef(uid));
  return snap.exists() ? (snap.data() as VerificationApplication) : null;
}

export interface PaidVerificationRow {
  uid: string;
  displayName: string;
  handle?: string;
  expiresAt: string;
}

/**
 * Master sprint Part A: the admin Verification tab also shows a READ-ONLY list of active paid
 * white verifications with their expiry dates (there's nothing to approve — buying it is instant).
 *
 * Queried as a single-field range on `verificationExpiresAt` deliberately: adding
 * `where("isVerified","==",true)` would turn this into a composite query needing an index that
 * isn't provisioned, and would fail silently. The white-badge filter is applied client-side
 * instead — a creator/publisher badge is permanent now, so any row still carrying a future expiry
 * is the paid white kind.
 */
export async function getActivePaidVerifications(): Promise<PaidVerificationRow[]> {
  try {
    const snap = await getDocs(
      query(collection(db, "users"), where("verificationExpiresAt", ">", new Date().toISOString()), limit(200))
    );
    const rows: PaidVerificationRow[] = [];
    snap.docs.forEach((d) => {
      const u = d.data() as {
        isVerified?: boolean;
        verifiedType?: string | null;
        displayName?: string;
        handle?: string;
        verificationExpiresAt?: string;
      };
      if (u.isVerified !== true || u.verifiedType || !u.verificationExpiresAt) return;
      rows.push({
        uid: d.id,
        displayName: u.displayName ?? "Reader",
        ...(u.handle ? { handle: u.handle } : {}),
        expiresAt: u.verificationExpiresAt,
      });
    });
    return rows.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  } catch (error) {
    await logError(error, { operation: "verification.getActivePaidVerifications" });
    return [];
  }
}

/** Admin-only (enforced by firestore.rules) — every application, newest submission first, for
 * the Verification Applications tab's Pending/Approved/Rejected filter to slice locally. */
export async function getAllApplications(): Promise<VerificationApplication[]> {
  const snap = await getDocs(query(collection(db, APPLICATIONS), orderBy("submittedAt", "desc")));
  return snap.docs.map((d) => d.data() as VerificationApplication);
}

/**
 * Re-stamps a badge change onto every denormalized copy of it.
 *
 * Audit finding (master sprint Part E): approveApplication only ever wrote the live profile, and
 * propagateProfileChange() accepts `{displayName, photoURL}` ONLY — it structurally cannot carry
 * badge fields. So a freshly approved creator's badge was missing from their existing feed posts
 * and from `publishedSeries.authorVerified/authorVerifiedType`, which is what series cards, the
 * Explore rails and search results all render from. Run by the approving admin, whose isAdmin()
 * rights cover both collections.
 *
 * Best-effort: a partially-propagated badge is a cosmetic staleness, and must never fail the
 * approval itself (the live profile is already correct at that point).
 */
export async function propagateVerificationBadge(uid: string): Promise<void> {
  try {
    const profileSnap = await getDoc(doc(db, "users", uid));
    if (!profileSnap.exists()) return;
    const tier = computeVerifiedType(profileSnap.data() as Parameters<typeof computeVerifiedType>[0]);
    const isVerified = tier !== null;

    const [postsSnap, seriesSnap] = await Promise.all([
      getDocs(query(collection(db, "creatorFeed"), where("uid", "==", uid), limit(500))),
      getDocs(query(collection(db, "publishedSeries"), where("authorId", "==", uid), limit(500))),
    ]);

    if (!postsSnap.empty) {
      const batch = writeBatch(db);
      postsSnap.docs.forEach((d) =>
        batch.update(d.ref, { isVerified, verifiedType: tier === "creator" || tier === "publisher" ? tier : null })
      );
      await batch.commit();
    }
    if (!seriesSnap.empty) {
      const batch = writeBatch(db);
      seriesSnap.docs.forEach((d) => batch.update(d.ref, { authorVerified: isVerified, authorVerifiedType: tier }));
      await batch.commit();
    }
  } catch (error) {
    await logError(error, { operation: "verification.propagateVerificationBadge", uid });
  }
}

/**
 * Approves `uid`'s application as a Creator or Publisher.
 *
 * Master sprint Part A: these two badges are FREE and PERMANENT — no expiry is written, and there
 * is no renewal. (Previously an approval started a 30-day window because creator/publisher
 * verification was a ₦1,500/₦2,000 monthly subscription; that billing is gone.) `verifiedType` is
 * required rather than optional: the white badge is bought, never applied for, so an application
 * can only ever resolve to creator or publisher.
 */
export async function approveApplication(
  uid: string,
  adminUid: string,
  verifiedType: "creator" | "publisher"
): Promise<void> {
  try {
    await updateUserPrefs(uid, {
      isVerified: true,
      verifiedType,
      // Explicitly cleared, not just omitted: an applicant may be carrying a stale expiry from a
      // lapsed white badge, and leaving it behind would make a permanent badge look temporary.
      verificationExpiresAt: null,
    });
    await updateDoc(applicationRef(uid), {
      status: "approved",
      reviewedAt: new Date().toISOString(),
      reviewedBy: adminUid,
    });
    await propagateVerificationBadge(uid);
    await createNotification(
      uid,
      NotificationType.BADGE_APPROVED,
      "You're verified!",
      verifiedType === "publisher"
        ? "🎉 Your application was approved — you're now a Verified Publisher. You can also set chapter prices now."
        : "🎉 Your application was approved — you're now a Verified Creator. You can also set chapter prices now.",
      "/profile"
    );
  } catch (error) {
    await logError(error, { operation: "verification.approveApplication", uid, adminUid });
    throw error;
  }
}

export async function rejectApplication(uid: string, adminUid: string, reason: string): Promise<void> {
  try {
    await updateDoc(applicationRef(uid), {
      status: "rejected",
      rejectionReason: reason.trim(),
      reviewedAt: new Date().toISOString(),
      reviewedBy: adminUid,
    });
    await createNotification(
      uid,
      NotificationType.MODERATION_ACTION,
      "Verification application reviewed",
      `Your verification application was reviewed — ${reason.trim()}. You can reapply after 30 days.`,
      "/profile"
    );
  } catch (error) {
    await logError(error, { operation: "verification.rejectApplication", uid, adminUid });
    throw error;
  }
}

/**
 * Announcements: who an announcement is for, and how long a banner/modal stays live. Pure and
 * client-safe, so the server fan-out (app/api/admin/announcements) and the in-app banner/modal
 * (components/announcements) agree on the audience.
 */
import type { AnnouncementTarget } from "@/types";

export const ANNOUNCEMENT_TARGETS: { value: AnnouncementTarget; label: string }[] = [
  { value: "everyone", label: "Everyone" },
  { value: "platinum", label: "Platinum members" },
  { value: "oba", label: "Oba members" },
  { value: "creators", label: "Creators" },
  { value: "publishers", label: "Publishers" },
];

export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_BODY_MAX = 1000;
export const LIVE_DAYS_DEFAULT = 7;
export const LIVE_DAYS_MAX = 30;

export function isAnnouncementTarget(v: unknown): v is AnnouncementTarget {
  return ANNOUNCEMENT_TARGETS.some((t) => t.value === v);
}

function future(iso: unknown, now: number): boolean {
  const t = typeof iso === "string" ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && t > now;
}

/** Whether `profile` is in the audience. Signed-out visitors only see "everyone". */
export function inAudience(profile: Record<string, unknown> | null | undefined, target: AnnouncementTarget, now = Date.now()): boolean {
  if (profile && (profile.isBanned === true || profile.isDeleted === true)) return false;
  if (target === "everyone") return true;
  if (!profile) return false;
  if (target === "platinum" && future(profile.obaUntil, now)) return true; // Oba includes Platinum
  if (target === "platinum") return profile.isPlatinum === true && (profile.isFounder === true || profile.isAdmin === true || future(profile.platinumUntil, now));
  if (target === "oba") return future(profile.obaUntil, now);
  if (target === "creators") return profile.isCreator === true;
  if (target === "publishers") return profile.isPublisher === true;
  return false;
}

/** Only links inside the app: a path like "/pricing#oba". */
export function safeAnnouncementLink(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^\/(?!\/)[\w\-./?=&#%]{0,200}$/.test(s) ? s : null;
}

export interface LiveAnnouncement {
  id: string;
  title: string;
  body: string;
  target: AnnouncementTarget;
  link: string | null;
  banner: boolean;
  modal: boolean;
  createdAt: string;
  expiresAt: string;
}

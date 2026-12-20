/**
 * Oba: the membership above Platinum, for people who want to be seen. Everything Platinum has,
 * more of it, plus presence: an animated name, an aura around their avatar everywhere it shows,
 * an entrance when people open their profile, and an arrival announcement when they drop into a
 * post's live comments.
 *
 * Data:
 *  - users/{uid}.obaUntil (ISO): paid-through date, written only by the payment handlers.
 *    Oba includes Platinum, so purchase also extends platinumUntil to at least obaUntil.
 *  - flair/{uid}: the public, server-written record every client loads once per session (a single
 *    query of active members) so names and avatars can render effects with no per-user lookups.
 *    { uid, until, name, aura, entrance, accent }
 *
 * Pack items (lib/packs.ts) ride on the same record and never expire.
 *
 * Pure and client-safe.
 */

import type { PackAuraItem, PackEntranceItem, PackNameItem } from "./packs";

export const OBA_MONTHLY_CREDITS = 1000;

/** An expiry that never comes: the founder's Oba, and limited-pack items once owned. */
export const OBA_PERMANENT_UNTIL = "9999-12-31T23:59:59.999Z";

export const OBA_TIERS = ["oba_monthly", "oba_annual"] as const;
export type ObaTier = (typeof OBA_TIERS)[number];
export function isObaTier(tier: unknown): tier is ObaTier {
  return tier === "oba_monthly" || tier === "oba_annual";
}

export const NAME_EFFECTS = [
  { id: "gold", label: "Royal Gold", hint: "A shimmer of beaten gold." },
  { id: "aurora", label: "Aurora", hint: "Northern lights drifting through your name." },
  { id: "fire", label: "Harmattan Fire", hint: "Embers that flicker as people read." },
  { id: "sakura", label: "Sakura", hint: "Soft pink, always in bloom." },
  { id: "neon", label: "Lagos Neon", hint: "Island nightlife, glowing." },
  { id: "glitch", label: "Glitch", hint: "Your name won't sit still." },
  { id: "kente", label: "Kente", hint: "Woven in gold, green and red." },
] as const;
export type NameEffect = (typeof NAME_EFFECTS)[number]["id"];

export const AURAS = [
  { id: "halo", label: "Halo", hint: "A turning ring of light." },
  { id: "embers", label: "Embers", hint: "Sparks rising around you." },
  { id: "petals", label: "Petals", hint: "Sakura circling your picture." },
  { id: "lightning", label: "Lightning", hint: "Crackling at the edges." },
  { id: "stars", label: "Orbit", hint: "Stars in orbit." },
  { id: "kente", label: "Kente Crown", hint: "A woven crown that never stops turning." },
] as const;
export type AuraEffect = (typeof AURAS)[number]["id"];

/** `sprite` is the drawing (lib/fxArt.ts) that stands for each entrance in pickers and arrivals. */
export const ENTRANCES = [
  { id: "crown", label: "Coronation", sprite: "crown", hint: "Gold coins rain and a crown lands." },
  { id: "thunder", label: "Thunderclap", sprite: "bolt", hint: "Lightning splits the screen; you arrive." },
  { id: "petals", label: "Petal Storm", sprite: "blossom", hint: "A wall of sakura parts for you." },
  { id: "drums", label: "Talking Drums", sprite: "drum", hint: "The drums announce you." },
  { id: "dragon", label: "Dragon Flight", sprite: "dragon", hint: "A jade dragon crosses the screen first." },
] as const;
export type EntranceEffect = (typeof ENTRANCES)[number]["id"];

export const ACCENTS = ["#d4a843", "#c9d6e8", "#e05a8a", "#3fe0b0", "#ff8a3d", "#9b6bff", "#ff4d4d"] as const;

export interface FlairRecord {
  uid: string;
  /** ISO Oba paid-through date: the base effects and crown render while this is in the future.
   * Absent for members who only wear pack items. */
  until?: string;
  name: NameEffect;
  aura: AuraEffect;
  entrance: EntranceEffect;
  accent: string;
  displayName?: string;
  /** Pack items being worn (lib/packs.ts); owned for good, so they render with or without Oba. */
  packName?: PackNameItem;
  packAura?: PackAuraItem;
  packEntrance?: PackEntranceItem;
  /** True while any pack item is worn, so clients can load these records alongside Oba's. */
  packed?: boolean;
}

export const DEFAULT_FLAIR: Pick<FlairRecord, "name" | "aura" | "entrance" | "accent"> = {
  name: "gold", aura: "halo", entrance: "crown", accent: ACCENTS[0],
};

export function validFlairChoice(input: Record<string, unknown>): Partial<Pick<FlairRecord, "name" | "aura" | "entrance" | "accent">> | null {
  const out: Partial<Pick<FlairRecord, "name" | "aura" | "entrance" | "accent">> = {};
  if (input.name !== undefined) {
    if (!NAME_EFFECTS.some((e) => e.id === input.name)) return null;
    out.name = input.name as NameEffect;
  }
  if (input.aura !== undefined) {
    if (!AURAS.some((e) => e.id === input.aura)) return null;
    out.aura = input.aura as AuraEffect;
  }
  if (input.entrance !== undefined) {
    if (!ENTRANCES.some((e) => e.id === input.entrance)) return null;
    out.entrance = input.entrance as EntranceEffect;
  }
  if (input.accent !== undefined) {
    if (!(ACCENTS as readonly string[]).includes(input.accent as string)) return null;
    out.accent = input.accent as string;
  }
  return Object.keys(out).length ? out : null;
}

/** Oba that's active right now (founders/admins don't get it for free: it's for being seen). */
export function obaActiveNow(profile: { obaUntil?: unknown } | null | undefined, now = Date.now()): boolean {
  const until = typeof profile?.obaUntil === "string" ? Date.parse(profile.obaUntil) : NaN;
  return Number.isFinite(until) && until > now;
}

export type Membership = "oba" | "platinum";

/**
 * The one membership to show for an account: Oba outranks Platinum, and nobody is shown as both.
 * Oba includes everything Platinum has, so an active Oba counts as Platinum for every perk even if
 * the stored isPlatinum flag was switched off.
 */
export function membershipOf(
  profile: { obaUntil?: unknown; isPlatinum?: unknown } | null | undefined,
  now = Date.now(),
): Membership | null {
  if (obaActiveNow(profile, now)) return "oba";
  return profile?.isPlatinum === true ? "platinum" : null;
}

/** Platinum perks: a Platinum member, Oba (which includes Platinum), or a referral-roulette pass. */
export function hasPlatinumPerks(profile: { obaUntil?: unknown; isPlatinum?: unknown; platinumPassUntil?: unknown } | null | undefined, now = Date.now()): boolean {
  if (membershipOf(profile, now) !== null) return true;
  const pass = typeof profile?.platinumPassUntil === "string" ? Date.parse(profile.platinumPassUntil) : NaN;
  return Number.isFinite(pass) && pass > now;
}

/**
 * The signed-in profile as the app should see it: an active Oba member always has Platinum on
 * (isPlatinum, and a platinumUntil at least as late as obaUntil), so every Platinum gate in the
 * app lets Oba through. Only used for the in-memory copy, never written back.
 */
export function withObaPlatinum<T extends { obaUntil?: unknown; isPlatinum?: unknown; platinumUntil?: unknown }>(profile: T, now = Date.now()): T {
  if (!obaActiveNow(profile, now)) return profile;
  const oba = profile.obaUntil as string;
  const plat = typeof profile.platinumUntil === "string" ? Date.parse(profile.platinumUntil) : NaN;
  const platinumUntil = Number.isFinite(plat) && plat >= Date.parse(oba) ? profile.platinumUntil : oba;
  if (profile.isPlatinum === true && platinumUntil === profile.platinumUntil) return profile;
  return { ...profile, isPlatinum: true, platinumUntil };
}

export function flairActive(flair: Pick<FlairRecord, "until"> | null | undefined, now = Date.now()): boolean {
  const until = flair?.until ? Date.parse(flair.until) : NaN;
  return Number.isFinite(until) && until > now;
}

/** What each membership gets, in one place, so the pricing page, members hub and server limits agree. */
/** `scheduled`: how many scheduled messages can be waiting to send at once. */
export const MEMBERSHIP_LIMITS = {
  free: { credits: 0, storySeconds: 30, voiceSeconds: 90, scheduled: 3 },
  platinum: { credits: 300, storySeconds: 90, voiceSeconds: 600, scheduled: 50 },
  oba: { credits: OBA_MONTHLY_CREDITS, storySeconds: 180, voiceSeconds: 1200, scheduled: 200 },
} as const;

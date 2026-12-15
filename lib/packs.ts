/**
 * Flair packs: sets of presence effects (an animated name, an avatar aura, an entrance) that
 * Platinum and Oba members buy with coins and keep for good.
 *
 *  - OFFICIAL packs live in this file. A limited one is sold only inside its `windows`; outside
 *    them it is VAULTED: no one can buy it, but everyone who owns it keeps using it forever.
 *    Bringing one back later (a "Legendary Classics" drop) is just another window:
 *      windows: [christmas2026Window, { from: "2029-12-01T00:00:00+01:00", until: "2030-01-06T00:00:00+01:00", label: "Legendary Classics" }]
 *  - CREATOR packs are built by monetised creators (app/packs/create), checked by an admin, and live
 *    in flairPacks/{id}. Every creator pack sells for CREATOR_PACK_PRICE_COINS; only an admin can
 *    raise one pack's price (never below the standard price, never by the creator).
 *
 * Owning a pack: users/{uid}/packs/{packId}, written only by the server after the coin payment.
 * Wearing it: the server copies the item into the public flair/{uid} record (packName / packAura /
 * packEntrance) with `packed: true`, so every client renders it from the same single flair load,
 * with no expiry: pack items never run out, Oba or not. The crown stays Oba's alone.
 *
 * Pure and client-safe.
 */

import type { FlairRecord, AuraEffect, EntranceEffect, NameEffect } from "./oba";
import { isCreatorFxSprite } from "./fxArt";

/* ----------------------------------------------------------------- styles */

/** Name styles any creator can use, and the ones only official (limited) packs have. */
export const CREATOR_NAME_STYLES = ["flow", "shimmer", "pulse"] as const;
export const EXCLUSIVE_NAME_STYLES = ["lights", "candycane"] as const;
export type PackNameStyle = (typeof CREATOR_NAME_STYLES)[number] | (typeof EXCLUSIVE_NAME_STYLES)[number];

export const CREATOR_AURA_MOTIONS = ["orbit", "rise", "flicker"] as const;
export const EXCLUSIVE_AURA_MOTIONS = ["snow"] as const;
export type PackAuraMotion = (typeof CREATOR_AURA_MOTIONS)[number] | (typeof EXCLUSIVE_AURA_MOTIONS)[number];

export const CREATOR_ENTRANCE_STYLES = ["rain", "burst", "sweep"] as const;
export const EXCLUSIVE_ENTRANCE_STYLES = ["sleigh"] as const;
export type PackEntranceStyle = (typeof CREATOR_ENTRANCE_STYLES)[number] | (typeof EXCLUSIVE_ENTRANCE_STYLES)[number];

export const STYLE_LABELS: Record<string, string> = {
  flow: "Flow", shimmer: "Shimmer", pulse: "Pulse", lights: "Fairy lights", candycane: "Candy cane",
  orbit: "Orbit", rise: "Rise", flicker: "Flicker", snow: "Snowfall",
  rain: "Rain", burst: "Burst", sweep: "Sweep", sleigh: "Sleigh ride",
};

/* ------------------------------------------------------------------ items */

/**
 * `badge`, `particles` and `emojis` hold drawing ids from lib/fxArt.ts ("snowflake", "spark"...).
 * Records written before the art existed hold emoji there; they render as the matching drawing
 * (fxSpriteFor), and the field names stay so those stored records keep working.
 */
export interface PackNameItem { packId: string; label: string; style: PackNameStyle; colors: string[]; badge?: string }
export interface PackAuraItem { packId: string; label: string; ring: string[]; particles: string[]; motion: PackAuraMotion }
export interface PackEntranceItem { packId: string; label: string; style: PackEntranceStyle; emojis: string[]; banner?: string }

export type PackSlot = "name" | "aura" | "entrance";
export const PACK_SLOTS: readonly PackSlot[] = ["name", "aura", "entrance"];
export const SLOT_FIELD = { name: "packName", aura: "packAura", entrance: "packEntrance" } as const;

export interface SaleWindow { from: string; until: string; label: string }

export interface FlairPack {
  id: string;
  name: string;
  tagline: string;
  official: boolean;
  priceCoins: number;
  /** Card colour. */
  accent: string;
  /** Official limited packs only. No windows = always on sale. */
  windows?: SaleWindow[];
  items: {
    name: Omit<PackNameItem, "packId">;
    aura: Omit<PackAuraItem, "packId">;
    entrance: Omit<PackEntranceItem, "packId">;
  };
  creatorUid?: string;
  creatorName?: string;
  /** Creator packs: pending → approved (on sale) → delisted (owners only), or rejected. */
  status?: "pending" | "approved" | "rejected" | "delisted";
  rejectionReason?: string;
  sales?: number;
  createdAt?: string;
}

/* -------------------------------------------------------------- catalogue */

export const CREATOR_PACK_PRICE_COINS = 500;
export const MAX_PACK_PRICE_COINS = 20_000;
export const MAX_PENDING_PACKS = 3;

/** Christmas 2026 comes off sale at midnight, 6 January 2027, Lagos time. */
export const CHRISTMAS_2026_WINDOW: SaleWindow = {
  from: "2026-12-01T00:00:00+01:00", until: "2027-01-06T00:00:00+01:00", label: "Christmas 2026",
};

export const OFFICIAL_PACKS: readonly FlairPack[] = [
  {
    id: "christmas-2026",
    name: "Christmas 2026",
    tagline: "Fairy lights in your name, snow round your picture and a sleigh to bring you in. Merry Christmas 2026.",
    official: true,
    priceCoins: 1000,
    accent: "#c0392b",
    windows: [CHRISTMAS_2026_WINDOW],
    items: {
      name: { label: "Christmas Lights", style: "lights", colors: ["#ff3b3b", "#2ecc71", "#ffd76a", "#4da3ff"], badge: "tree" },
      aura: { label: "Snowfall Wreath", ring: ["#c0392b", "#1f8a4c"], particles: ["snowflake", "sparkle", "snowflake", "snowflake"], motion: "snow" },
      entrance: { label: "Sleigh Ride", style: "sleigh", emojis: ["snowflake", "gift", "star", "tree", "bell"], banner: "Merry Christmas 2026" },
    },
  },
];

export function officialPack(id: unknown): FlairPack | null {
  return OFFICIAL_PACKS.find((p) => p.id === id) ?? null;
}

/* ------------------------------------------------------------------- sale */

const ms = (iso: string) => Date.parse(iso);

/** The sale window open right now, if any. Packs without windows are always on sale. */
export function currentWindow(pack: Pick<FlairPack, "windows">, now = Date.now()): SaleWindow | null {
  if (!pack.windows?.length) return null;
  return pack.windows.find((w) => ms(w.from) <= now && now < ms(w.until)) ?? null;
}

export function packOnSale(pack: Pick<FlairPack, "windows" | "official" | "status">, now = Date.now()): boolean {
  if (!pack.official) return pack.status === "approved";
  if (!pack.windows?.length) return true;
  return currentWindow(pack, now) !== null;
}

/** Limited and not on sale now: owners only. */
export function packVaulted(pack: Pick<FlairPack, "windows" | "official" | "status">, now = Date.now()): boolean {
  return !!pack.official && !!pack.windows?.length && !packOnSale(pack, now);
}

/** Whole days until the current window closes (for "leaves the store in 12 days"). */
export function daysLeft(pack: Pick<FlairPack, "windows">, now = Date.now()): number | null {
  const w = currentWindow(pack, now);
  return w ? Math.max(0, Math.ceil((ms(w.until) - now) / 86_400_000)) : null;
}

/** The price a buyer pays: official packs at their own price; a creator pack never below standard. */
export function packPrice(pack: Pick<FlairPack, "official" | "priceCoins">): number {
  if (pack.official) return pack.priceCoins;
  const p = Number.isSafeInteger(pack.priceCoins) ? pack.priceCoins : CREATOR_PACK_PRICE_COINS;
  return Math.min(MAX_PACK_PRICE_COINS, Math.max(CREATOR_PACK_PRICE_COINS, p));
}

/** An admin's new price for a creator pack: a whole number from the standard price up. */
export function validAdminPrice(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= CREATOR_PACK_PRICE_COINS && value <= MAX_PACK_PRICE_COINS ? value : null;
}

/** The item a pack puts in one slot, stamped with the pack id (what's copied to flair/{uid}). */
export function packItem(pack: FlairPack, slot: "name"): PackNameItem;
export function packItem(pack: FlairPack, slot: "aura"): PackAuraItem;
export function packItem(pack: FlairPack, slot: "entrance"): PackEntranceItem;
export function packItem(pack: FlairPack, slot: PackSlot): PackNameItem | PackAuraItem | PackEntranceItem;
export function packItem(pack: FlairPack, slot: PackSlot) {
  return { ...pack.items[slot], packId: pack.id };
}

/** True when a stored pack's items have everything the renderers read. */
export function wellFormedItems(items: unknown): items is FlairPack["items"] {
  const i = items as Partial<FlairPack["items"]> | null | undefined;
  return !!i && !!i.name && Array.isArray(i.name.colors) && i.name.colors.length > 0
    && !!i.aura && Array.isArray(i.aura.ring) && Array.isArray(i.aura.particles)
    && !!i.entrance && Array.isArray(i.entrance.emojis);
}

/* -------------------------------------------------------- creator drafts */

const HEX = /^#[0-9a-f]{6}$/i;
/** A shape a creator can scatter: one of Ileotaku's own drawings (lib/fxArt.ts), never an emoji. */
export function isPackSprite(value: unknown): value is string {
  return isCreatorFxSprite(value);
}

function cleanText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const t = value.replace(/\s+/g, " ").trim();
  if (t.length < min || t.length > max || /[<>]/.test(t)) return null;
  return t;
}

function colors(value: unknown, min: number, max: number): string[] | null {
  if (!Array.isArray(value) || value.length < min || value.length > max) return null;
  return value.every((c) => typeof c === "string" && HEX.test(c)) ? value.map((c: string) => c.toLowerCase()) : null;
}

function sprites(value: unknown, min: number, max: number): string[] | null {
  if (!Array.isArray(value) || value.length < min || value.length > max) return null;
  return value.every(isPackSprite) ? [...value] : null;
}

export type CreatorPackDraft = Pick<FlairPack, "name" | "tagline" | "accent" | "items">;

/** Validates what a creator submits. Exclusive (official-only) styles are refused. */
export function validCreatorPackDraft(input: unknown): { ok: true; draft: CreatorPackDraft } | { ok: false; message: string } {
  const i = (input ?? {}) as Record<string, unknown>;
  const items = (i.items ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const name = cleanText(i.name, 3, 40);
  if (!name) return { ok: false, message: "Give the pack a name (3 to 40 characters)." };
  const tagline = cleanText(i.tagline ?? "", 0, 120);
  if (tagline === null) return { ok: false, message: "Keep the description under 120 characters." };

  const n = items.name ?? {};
  const nLabel = cleanText(n.label, 2, 24);
  const nColors = colors(n.colors, 2, 4);
  if (!nLabel || !nColors || !(CREATOR_NAME_STYLES as readonly string[]).includes(n.style as string)) {
    return { ok: false, message: "The name effect needs a title, a style and 2 to 4 colours." };
  }
  const a = items.aura ?? {};
  const aLabel = cleanText(a.label, 2, 24);
  const ring = colors(a.ring, 2, 2);
  const particles = sprites(a.particles, 1, 4);
  if (!aLabel || !ring || !particles || !(CREATOR_AURA_MOTIONS as readonly string[]).includes(a.motion as string)) {
    return { ok: false, message: "The aura needs a title, two ring colours, 1 to 4 shapes and a motion." };
  }
  const e = items.entrance ?? {};
  const eLabel = cleanText(e.label, 2, 24);
  const eEmojis = sprites(e.emojis, 1, 5);
  const banner = e.banner === undefined || e.banner === "" ? "" : cleanText(e.banner, 2, 40);
  if (!eLabel || !eEmojis || banner === null || !(CREATOR_ENTRANCE_STYLES as readonly string[]).includes(e.style as string)) {
    return { ok: false, message: "The entrance needs a title, 1 to 5 shapes, a style, and a banner under 40 characters." };
  }
  return {
    ok: true,
    draft: {
      name,
      tagline,
      accent: nColors[0],
      items: {
        name: { label: nLabel, style: n.style as PackNameStyle, colors: nColors },
        aura: { label: aLabel, ring, particles, motion: a.motion as PackAuraMotion },
        entrance: { label: eLabel, style: e.style as PackEntranceStyle, emojis: eEmojis, ...(banner ? { banner } : {}) },
      },
    },
  };
}

/* ------------------------------------------------------- what to render */

export interface ResolvedFlair {
  uid: string;
  /** Paying Oba member right now: the crown and the base effects. */
  oba: boolean;
  accent: string;
  displayName?: string;
  /** Base effect ids (used when the slot has no pack item and Oba is active). */
  name: NameEffect;
  aura: AuraEffect;
  entrance: EntranceEffect;
  packName?: PackNameItem;
  packAura?: PackAuraItem;
  packEntrance?: PackEntranceItem;
  nameOn: boolean;
  auraOn: boolean;
  entranceOn: boolean;
}

/**
 * What a flair record shows right now. Oba's base effects and crown last while `until` (the Oba
 * paid-through date) is in the future; pack items show for good. Null when nothing shows.
 */
export function resolveFlair(record: (Partial<FlairRecord> & { uid: string }) | null | undefined, now = Date.now()): ResolvedFlair | null {
  if (!record) return null;
  const until = typeof record.until === "string" ? Date.parse(record.until) : NaN;
  const oba = Number.isFinite(until) && until > now;
  const r: ResolvedFlair = {
    uid: record.uid,
    oba,
    accent: record.accent ?? "#d4a843",
    displayName: record.displayName,
    name: record.name ?? "gold",
    aura: record.aura ?? "halo",
    entrance: record.entrance ?? "crown",
    packName: record.packName,
    packAura: record.packAura,
    packEntrance: record.packEntrance,
    nameOn: oba || !!record.packName,
    auraOn: oba || !!record.packAura,
    entranceOn: oba || !!record.packEntrance,
  };
  return r.nameOn || r.auraOn || r.entranceOn ? r : null;
}

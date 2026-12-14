/**
 * ÍléOtaku Ads: our own self-serve ad system (no third-party ad networks).
 *
 * Shared by the advertiser dashboard, the ad slots and the server. Everything that costs money is
 * in integer kobo. Prices are a fixed rate card, not an auction, so an advertiser always knows
 * what they pay; the rate is locked into a campaign when it's created so later rate changes never
 * reprice a running campaign. See docs/in-house-ads.md for where the numbers come from.
 *
 * All ad revenue belongs to the platform: creators earn nothing from ads
 * (CREATOR_SPLITS.adRevenue is 0 in lib/earningsConfig.ts).
 */
import { GENRES } from "./utils";

export type AdObjective = "awareness" | "traffic";
export type AdPlacement = "feed" | "home" | "reader" | "sidebar";
export type AdCampaignStatus = "draft" | "in_review" | "active" | "paused" | "rejected" | "ended";
export type AdCta = (typeof AD_CTAS)[number];

/** What each objective is billed on: awareness per 1,000 viewable impressions, traffic per click. */
export const AD_RATES = {
  /** ₦1,000 per 1,000 viewable impressions (CPM). */
  awareness: { model: "cpm" as const, rateKobo: 100_000 },
  /** ₦80 per click (CPC). Impressions on a traffic campaign are free. */
  traffic: { model: "cpc" as const, rateKobo: 8_000 },
};

export const AD_MIN_BUDGET_KOBO = 500_000; // ₦5,000 per top-up
export const AD_MAX_TOPUP_KOBO = 500_000_000; // ₦5,000,000 per card payment
export const AD_MIN_DAILY_CAP_KOBO = 100_000; // ₦1,000 a day
/** VAT is added on top of the ad budget at checkout (Nigeria, 7.5%). */
export const AD_VAT_BPS = 750;
/** A viewer sees the same campaign at most this many charged times a day. */
export const AD_FREQUENCY_CAP = 3;
/** Clicks charged per viewer per campaign per day. */
export const AD_CLICK_CAP = 2;
export const AD_MAX_CREATIVES = 3;
export const AD_MAX_GENRES = 5;

export const AD_PLACEMENTS: { id: AdPlacement; label: string; where: string }[] = [
  { id: "feed", label: "Feed", where: "Full-screen card between posts in the video feed (every 6th post)" },
  { id: "home", label: "Home", where: "Card on the home page" },
  { id: "reader", label: "Between chapters", where: "Banner on the next-chapter card in the comic and novel readers" },
  { id: "sidebar", label: "Reader sidebar", where: "Side rail next to novels on large screens" },
];

export const AD_CTAS = ["Learn more", "Shop now", "Sign up", "Read now", "Watch now", "Download", "Book now", "Contact us"] as const;

export const AD_STATUS_LABEL: Record<AdCampaignStatus, string> = {
  draft: "Draft",
  in_review: "In review",
  active: "Approved",
  paused: "Paused",
  rejected: "Needs changes",
  ended: "Ended",
};

export interface AdCreative {
  id: string;
  brandName: string;
  headline: string;
  body: string;
  imageUrl: string;
  ctaLabel: AdCta;
  destinationUrl: string;
}

export interface AdCampaignInput {
  name: string;
  objective: AdObjective;
  placements: AdPlacement[];
  genres: string[];
  startAt: string | null;
  endAt: string | null;
  dailyCapKobo: number | null;
  creatives: AdCreative[];
}

/** Totals kept on the campaign document. */
export interface AdTotals {
  impressions: number;
  clicks: number;
  spentKobo: number;
}

export interface AdCampaign extends AdCampaignInput, AdTotals {
  id: string;
  ownerUid: string;
  ownerName: string;
  status: AdCampaignStatus;
  pricingModel: "cpm" | "cpc";
  rateKobo: number;
  /** Everything ever paid in (excluding VAT). */
  budgetKobo: number;
  /** Unspent budget returned to the advertiser by an admin. */
  refundedKobo: number;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdDailyStats {
  date: string;
  impressions: number;
  clicks: number;
  spendKobo: number;
  byPlacement: Partial<Record<AdPlacement, { impressions: number; clicks: number; spendKobo: number }>>;
  byCreative: Record<string, { impressions: number; clicks: number; spendKobo: number }>;
}

export interface AdFunding {
  id: string;
  amountKobo: number;
  vatKobo: number;
  method: "paystack" | "offline";
  reference: string;
  note?: string;
  at: string;
}

/** What a slot receives from /api/ads/serve. */
export interface ServedAd {
  token: string;
  campaignId: string;
  placement: AdPlacement;
  creative: Omit<AdCreative, "id"> & { id: string };
}

export function remainingKobo(c: Pick<AdCampaign, "budgetKobo" | "spentKobo" | "refundedKobo">): number {
  return Math.max(0, c.budgetKobo - c.spentKobo - c.refundedKobo);
}

/** Cost of one billable event: a viewable impression (CPM) or a click (CPC). */
export function unitCostKobo(c: Pick<AdCampaign, "pricingModel" | "rateKobo">): number {
  return c.pricingModel === "cpm" ? Math.max(1, Math.round(c.rateKobo / 1000)) : c.rateKobo;
}

/** VAT added on top of an ad budget, and the total charged to the card. */
export function adCheckout(budgetKobo: number): { budgetKobo: number; vatKobo: number; totalKobo: number } {
  // Rounded to whole naira so the card charge is always a whole-naira amount.
  const vatKobo = Math.round((budgetKobo * AD_VAT_BPS) / 10_000 / 100) * 100;
  return { budgetKobo, vatKobo, totalKobo: budgetKobo + vatKobo };
}

export function topUpProblem(budgetKobo: number): string | null {
  if (!Number.isSafeInteger(budgetKobo) || budgetKobo <= 0) return "Enter an amount.";
  if (budgetKobo % 100 !== 0) return "Use whole naira.";
  if (budgetKobo < AD_MIN_BUDGET_KOBO) return `The minimum top-up is ${nairaLabel(AD_MIN_BUDGET_KOBO)}.`;
  if (budgetKobo > AD_MAX_TOPUP_KOBO) return `The most you can add in one payment is ${nairaLabel(AD_MAX_TOPUP_KOBO)}.`;
  return null;
}

/** Rough delivery estimate for a budget, shown while planning. */
export function estimateResults(objective: AdObjective, budgetKobo: number): { impressions: number; clicks: number } {
  if (budgetKobo <= 0) return { impressions: 0, clicks: 0 };
  if (objective === "awareness") {
    const impressions = Math.floor(budgetKobo / unitCostKobo({ pricingModel: "cpm", rateKobo: AD_RATES.awareness.rateKobo }));
    // A typical in-feed click-through rate of ~0.5–1%.
    return { impressions, clicks: Math.round(impressions * 0.006) };
  }
  const clicks = Math.floor(budgetKobo / AD_RATES.traffic.rateKobo);
  return { impressions: Math.round(clicks / 0.008), clicks };
}

export function nairaLabel(kobo: number): string {
  const naira = kobo / 100;
  return "₦" + naira.toLocaleString("en-NG", { minimumFractionDigits: Number.isInteger(naira) ? 0 : 2, maximumFractionDigits: 2 });
}

/** Day key in West Africa Time (UTC+1, no daylight saving), used for daily stats and caps. */
export function adDayKey(at: Date | number = Date.now()): string {
  const ms = typeof at === "number" ? at : at.getTime();
  return new Date(ms + 3_600_000).toISOString().slice(0, 10);
}

export function ctr(impressions: number, clicks: number): number {
  return impressions > 0 ? clicks / impressions : 0;
}

const URL_MAX = 500;
const CLOUDINARY_IMAGE = /^https:\/\/res\.cloudinary\.com\/[A-Za-z0-9_-]+\/image\/upload\//;

/** A landing page must be a plain https link (no javascript:, data:, or credentials in the URL). */
export function destinationProblem(raw: string): string | null {
  const value = raw.trim();
  if (!value) return "Add the link people go to when they tap your ad.";
  if (value.length > URL_MAX) return "That link is too long.";
  let url: URL;
  try { url = new URL(value); } catch { return "Enter a full link starting with https://"; }
  if (url.protocol !== "https:") return "Links must start with https://";
  if (url.username || url.password) return "Links can't contain a username or password.";
  if (!url.hostname.includes(".")) return "Enter a real website address.";
  return null;
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Validates and normalises a creative. Returns the clean creative or a message for the advertiser. */
export function parseCreative(raw: unknown, id: string): { creative?: AdCreative; problem?: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const brandName = text(r.brandName, 40);
  const headline = text(r.headline, 60);
  const body = text(r.body, 140);
  const imageUrl = typeof r.imageUrl === "string" ? r.imageUrl.trim() : "";
  const ctaLabel = AD_CTAS.find((c) => c === r.ctaLabel) ?? "Learn more";
  const destinationUrl = typeof r.destinationUrl === "string" ? r.destinationUrl.trim() : "";
  if (!brandName) return { problem: "Add your brand or business name." };
  if (!headline) return { problem: "Add a headline." };
  if (!CLOUDINARY_IMAGE.test(imageUrl) || imageUrl.length > URL_MAX) return { problem: "Upload an image for this ad." };
  const bad = destinationProblem(destinationUrl);
  if (bad) return { problem: bad };
  return { creative: { id, brandName, headline, body, imageUrl, ctaLabel, destinationUrl: new URL(destinationUrl).toString() } };
}

/** Validates a whole campaign form. Draft saves are lenient about creatives (`requireCreatives`). */
export function parseCampaignInput(raw: unknown, requireCreatives: boolean): { input?: AdCampaignInput; problem?: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const name = text(r.name, 80);
  if (!name) return { problem: "Give the campaign a name." };
  const objective: AdObjective = r.objective === "traffic" ? "traffic" : "awareness";
  const placements = Array.isArray(r.placements)
    ? AD_PLACEMENTS.map((p) => p.id).filter((id) => (r.placements as unknown[]).includes(id))
    : [];
  if (!placements.length) return { problem: "Pick at least one placement." };
  const genres = Array.isArray(r.genres) ? GENRES.filter((g) => (r.genres as unknown[]).includes(g)).slice(0, AD_MAX_GENRES) : [];
  const date = (v: unknown) => (typeof v === "string" && v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  const startAt = date(r.startAt);
  const endAt = date(r.endAt);
  if (startAt && endAt && Date.parse(endAt) <= Date.parse(startAt)) return { problem: "The end date must be after the start date." };
  let dailyCapKobo: number | null = null;
  if (r.dailyCapKobo !== null && r.dailyCapKobo !== undefined && r.dailyCapKobo !== "" && r.dailyCapKobo !== 0) {
    const cap = Number(r.dailyCapKobo);
    if (!Number.isSafeInteger(cap) || cap < AD_MIN_DAILY_CAP_KOBO) return { problem: `A daily limit must be at least ${nairaLabel(AD_MIN_DAILY_CAP_KOBO)}.` };
    dailyCapKobo = cap;
  }
  const list = Array.isArray(r.creatives) ? r.creatives.slice(0, AD_MAX_CREATIVES) : [];
  const creatives: AdCreative[] = [];
  for (let i = 0; i < list.length; i++) {
    const { creative, problem } = parseCreative(list[i], "abc"[i]);
    if (creative) creatives.push(creative);
    else if (requireCreatives) return { problem: `Ad ${i + 1}: ${problem}` };
  }
  if (requireCreatives && !creatives.length) return { problem: "Add at least one ad." };
  return { input: { name, objective, placements, genres, startAt, endAt, dailyCapKobo, creatives } };
}

/** Why a campaign isn't delivering right now (null = it can run). Pure, used by server and UI. */
export function deliveryBlocker(
  c: Pick<AdCampaign, "status" | "startAt" | "endAt" | "budgetKobo" | "spentKobo" | "refundedKobo" | "pricingModel" | "rateKobo" | "dailyCapKobo">,
  todaySpendKobo: number,
  now = Date.now(),
): string | null {
  if (c.status === "draft") return "Not submitted yet";
  if (c.status === "in_review") return "Waiting for review";
  if (c.status === "rejected") return "Needs changes";
  if (c.status === "paused") return "Paused";
  if (c.status === "ended") return "Ended";
  if (c.startAt && Date.parse(c.startAt) > now) return "Scheduled";
  if (c.endAt && Date.parse(c.endAt) <= now) return "Finished";
  if (remainingKobo(c) < unitCostKobo(c)) return "Out of budget";
  if (c.dailyCapKobo && todaySpendKobo + unitCostKobo(c) > c.dailyCapKobo) return "Daily limit reached";
  return null;
}

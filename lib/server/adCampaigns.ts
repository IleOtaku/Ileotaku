import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import {
  AD_CLICK_CAP, AD_FREQUENCY_CAP, AD_RATES, adDayKey, deliveryBlocker, parseCampaignInput, remainingKobo, unitCostKobo,
  type AdCampaign, type AdCampaignStatus, type AdDailyStats, type AdFunding, type AdPlacement, type ServedAd,
} from "../adsConfig";

/**
 * Server side of ÍléOtaku Ads (lib/adsConfig.ts). Every collection here is server-only: Firestore
 * rules deny all client access by default, so campaigns, budgets and counters can only change
 * through these functions.
 *
 *   adCampaigns/{id}                 the campaign, its creatives, budget and running totals
 *   adCampaigns/{id}/daily/{day}     per-day stats (WAT), split by placement and creative
 *   adCampaigns/{id}/funding/{ref}   each payment or admin credit, keyed by its reference
 *   adEvents/{nonce}                 one per served ad: dedupes impressions and clicks
 *   adFrequency/{hash}               per viewer, campaign and day: charged impressions and clicks
 *   adAudit/{auto}                   admin decisions
 */
export const AD_CAMPAIGNS = "adCampaigns";
const AD_EVENTS = "adEvents";
const AD_FREQUENCY = "adFrequency";
const AD_AUDIT = "adAudit";

const ID = /^[A-Za-z0-9_-]{6,64}$/;
export function assertCampaignId(raw: unknown): string {
  if (typeof raw !== "string" || !ID.test(raw)) throw new HttpError(400, "Unknown campaign.");
  return raw;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

export function toCampaign(id: string, d: Record<string, unknown>): AdCampaign {
  return {
    id,
    ownerUid: String(d.ownerUid ?? ""),
    ownerName: String(d.ownerName ?? ""),
    name: String(d.name ?? ""),
    objective: d.objective === "traffic" ? "traffic" : "awareness",
    placements: Array.isArray(d.placements) ? (d.placements as AdPlacement[]) : [],
    genres: Array.isArray(d.genres) ? (d.genres as string[]) : [],
    startAt: typeof d.startAt === "string" ? d.startAt : null,
    endAt: typeof d.endAt === "string" ? d.endAt : null,
    dailyCapKobo: typeof d.dailyCapKobo === "number" ? d.dailyCapKobo : null,
    creatives: Array.isArray(d.creatives) ? (d.creatives as AdCampaign["creatives"]) : [],
    status: (d.status as AdCampaignStatus) ?? "draft",
    pricingModel: d.pricingModel === "cpc" ? "cpc" : "cpm",
    rateKobo: num(d.rateKobo),
    budgetKobo: num(d.budgetKobo),
    spentKobo: num(d.spentKobo),
    refundedKobo: num(d.refundedKobo),
    impressions: num(d.impressions),
    clicks: num(d.clicks),
    reviewNote: typeof d.reviewNote === "string" ? d.reviewNote : null,
    reviewedBy: typeof d.reviewedBy === "string" ? d.reviewedBy : null,
    reviewedAt: typeof d.reviewedAt === "string" ? d.reviewedAt : null,
    submittedAt: typeof d.submittedAt === "string" ? d.submittedAt : null,
    createdAt: String(d.createdAt ?? ""),
    updatedAt: String(d.updatedAt ?? ""),
  };
}

/* ------------------------------ Advertiser ------------------------------ */

const MAX_CAMPAIGNS_PER_OWNER = 50;

export async function createCampaign(db: Firestore, ownerUid: string, ownerName: string, raw: unknown): Promise<AdCampaign> {
  const { input, problem } = parseCampaignInput(raw, false);
  if (!input) throw new HttpError(400, problem ?? "Check the campaign details.");
  const existing = await db.collection(AD_CAMPAIGNS).where("ownerUid", "==", ownerUid).count().get();
  if (existing.data().count >= MAX_CAMPAIGNS_PER_OWNER) throw new HttpError(429, "You've reached the campaign limit. End or reuse an old campaign.");
  const rate = AD_RATES[input.objective];
  const now = new Date().toISOString();
  const ref = db.collection(AD_CAMPAIGNS).doc();
  const data = {
    ...input, ownerUid, ownerName: ownerName.slice(0, 80), status: "draft" as const,
    pricingModel: rate.model, rateKobo: rate.rateKobo,
    budgetKobo: 0, spentKobo: 0, refundedKobo: 0, impressions: 0, clicks: 0,
    reviewNote: null, reviewedBy: null, reviewedAt: null, submittedAt: null, createdAt: now, updatedAt: now,
  };
  await ref.create(data);
  return toCampaign(ref.id, data);
}

async function ownCampaign(db: Firestore, id: string, uid: string) {
  const ref = db.collection(AD_CAMPAIGNS).doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.get("ownerUid") !== uid) throw new HttpError(404, "Campaign not found.");
  return { ref, campaign: toCampaign(id, snap.data()!) };
}

export async function listOwnCampaigns(db: Firestore, uid: string): Promise<AdCampaign[]> {
  const snap = await db.collection(AD_CAMPAIGNS).where("ownerUid", "==", uid).get();
  return snap.docs.map((d) => toCampaign(d.id, d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The campaign with its last `days` of daily stats (oldest first) and funding history. */
export async function campaignReport(db: Firestore, id: string, uid: string | null, days = 30) {
  const ref = db.collection(AD_CAMPAIGNS).doc(id);
  const snap = await ref.get();
  if (!snap.exists || (uid !== null && snap.get("ownerUid") !== uid)) throw new HttpError(404, "Campaign not found.");
  const campaign = toCampaign(id, snap.data()!);
  const since = adDayKey(Date.now() - (days - 1) * 86_400_000);
  const [dailySnap, fundingSnap] = await Promise.all([
    ref.collection("daily").where("date", ">=", since).get(),
    ref.collection("funding").get(),
  ]);
  const daily = dailySnap.docs.map((d) => d.data() as AdDailyStats).sort((a, b) => a.date.localeCompare(b.date));
  const funding = fundingSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as AdFunding).sort((a, b) => b.at.localeCompare(a.at));
  const today = daily.find((d) => d.date === adDayKey());
  return { campaign, daily, funding, delivery: deliveryBlocker(campaign, today?.spendKobo ?? 0) };
}

/** Saves edits. Changing what people see (or where) on an approved campaign sends it back to review. */
export async function updateCampaign(db: Firestore, id: string, uid: string, raw: unknown): Promise<AdCampaign> {
  const { ref, campaign } = await ownCampaign(db, id, uid);
  if (campaign.status === "ended") throw new HttpError(409, "This campaign has ended. Start a new one.");
  const { input, problem } = parseCampaignInput(raw, campaign.status !== "draft" && campaign.status !== "rejected");
  if (!input) throw new HttpError(400, problem ?? "Check the campaign details.");
  if (input.objective !== campaign.objective && campaign.spentKobo > 0)
    throw new HttpError(409, "A campaign that has already spent can't change its goal. Start a new campaign instead.");
  const seen = JSON.stringify({ c: campaign.creatives, p: campaign.placements, g: campaign.genres });
  const next = JSON.stringify({ c: input.creatives, p: input.placements, g: input.genres });
  const needsReview = (campaign.status === "active" || campaign.status === "paused") && seen !== next;
  const rate = AD_RATES[input.objective];
  const patch: Record<string, unknown> = { ...input, updatedAt: new Date().toISOString() };
  if (input.objective !== campaign.objective) { patch.pricingModel = rate.model; patch.rateKobo = rate.rateKobo; }
  if (needsReview) { patch.status = "in_review"; patch.submittedAt = patch.updatedAt; patch.reviewNote = null; }
  await ref.update(patch);
  return toCampaign(id, { ...campaign, ...patch });
}

/** submit / pause / resume / end, as the owner. */
export async function ownerAction(db: Firestore, id: string, uid: string, action: string): Promise<AdCampaign> {
  const { ref, campaign } = await ownCampaign(db, id, uid);
  const at = new Date().toISOString();
  let patch: Record<string, unknown>;
  if (action === "submit") {
    if (campaign.status !== "draft" && campaign.status !== "rejected") throw new HttpError(409, "This campaign is already submitted.");
    const { problem } = parseCampaignInput(campaign, true);
    if (problem) throw new HttpError(400, problem);
    patch = { status: "in_review", submittedAt: at, reviewNote: null };
  } else if (action === "pause") {
    if (campaign.status !== "active") throw new HttpError(409, "Only a running campaign can be paused.");
    patch = { status: "paused" };
  } else if (action === "resume") {
    if (campaign.status !== "paused") throw new HttpError(409, "This campaign isn't paused.");
    patch = { status: "active" };
  } else if (action === "end") {
    if (campaign.status === "ended") throw new HttpError(409, "Already ended.");
    patch = { status: "ended", endedAt: at };
  } else {
    throw new HttpError(400, "Unknown action.");
  }
  patch.updatedAt = at;
  await ref.update(patch);
  return toCampaign(id, { ...campaign, ...patch });
}

/* -------------------------------- Funding ------------------------------- */

/**
 * Adds paid budget to a campaign inside the Paystack settlement transaction
 * (lib/server/settlePaystackCharge.ts). The funding doc id is the payment reference, so a
 * retried webhook can't add the same money twice. Call after every tx.get of the transaction.
 */
export async function readCampaignForFunding(tx: Transaction, db: Firestore, campaignId: string, uid: string) {
  const ref = db.collection(AD_CAMPAIGNS).doc(campaignId);
  const snap = await tx.get(ref);
  if (!snap.exists || snap.get("ownerUid") !== uid) return null;
  if (snap.get("status") === "ended") return null;
  return ref;
}

export function addFundingInTx(
  tx: Transaction, ref: FirebaseFirestore.DocumentReference,
  f: { amountKobo: number; vatKobo: number; method: "paystack" | "offline"; reference: string; note?: string; by?: string },
) {
  const at = new Date().toISOString();
  tx.create(ref.collection("funding").doc(f.reference), { ...f, at });
  tx.update(ref, { budgetKobo: FieldValue.increment(f.amountKobo), updatedAt: at });
}

/* -------------------------------- Admin --------------------------------- */

export async function adminList(db: Firestore, view: "review" | "all") {
  const q = view === "review"
    ? db.collection(AD_CAMPAIGNS).where("status", "==", "in_review")
    : db.collection(AD_CAMPAIGNS).orderBy("updatedAt", "desc").limit(200);
  const snap = await q.get();
  return snap.docs.map((d) => toCampaign(d.id, d.data()));
}

/** Platform-wide ad money, for the finance tab: paid in, delivered (earned) and owed back. */
export async function adMoneySummary(db: Firestore) {
  const snap = await db.collection(AD_CAMPAIGNS).get();
  let fundedKobo = 0, spentKobo = 0, refundedKobo = 0, live = 0;
  snap.forEach((d) => {
    const c = toCampaign(d.id, d.data());
    fundedKobo += c.budgetKobo; spentKobo += c.spentKobo; refundedKobo += c.refundedKobo;
    if (c.status === "active" && remainingKobo(c) > 0) live++;
  });
  return { fundedKobo, spentKobo, refundedKobo, unspentKobo: fundedKobo - spentKobo - refundedKobo, campaigns: snap.size, live };
}

export async function adminAction(
  db: Firestore, adminUid: string, id: string, action: string, note: string, amountKobo?: number, reference?: string,
): Promise<AdCampaign> {
  const ref = db.collection(AD_CAMPAIGNS).doc(id);
  const at = new Date().toISOString();
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpError(404, "Campaign not found.");
    const c = toCampaign(id, snap.data()!);
    if (c.ownerUid === adminUid && (action === "approve" || action === "credit")) throw new HttpError(403, "Another admin has to review your own campaign.");
    let patch: Record<string, unknown> = { updatedAt: at };
    if (action === "approve" || action === "reject") {
      if (c.status !== "in_review") throw new HttpError(409, "This campaign isn't waiting for review.");
      if (action === "reject" && !note) throw new HttpError(400, "Tell the advertiser what to change.");
      patch = { ...patch, status: action === "approve" ? "active" : "rejected", reviewNote: note || null, reviewedBy: adminUid, reviewedAt: at };
    } else if (action === "pause") {
      if (c.status !== "active") throw new HttpError(409, "Only a running campaign can be paused.");
      patch = { ...patch, status: "paused", reviewNote: note || "Paused by ÍléOtaku." };
    } else if (action === "credit") {
      // Budget paid outside Paystack (bank transfer, invoice). Recorded with its own reference.
      if (!Number.isSafeInteger(amountKobo) || (amountKobo as number) <= 0 || (amountKobo as number) % 100 !== 0)
        throw new HttpError(400, "Enter the amount received in whole naira.");
      const refId = (reference ?? "").trim();
      if (!/^[A-Za-z0-9_.-]{4,80}$/.test(refId)) throw new HttpError(400, "Enter the bank or invoice reference.");
      const funding = await tx.get(ref.collection("funding").doc("offline-" + refId));
      if (funding.exists) throw new HttpError(409, "That reference is already recorded.");
      if (c.status === "ended") throw new HttpError(409, "This campaign has ended.");
      addFundingInTx(tx, ref, { amountKobo: amountKobo as number, vatKobo: 0, method: "offline", reference: "offline-" + refId, note, by: adminUid });
      patch = {};
    } else if (action === "refund") {
      // Ends the campaign and records the unspent budget as returned. The money itself is sent
      // back by hand (Paystack dashboard refund or bank transfer); this keeps the books right.
      const left = remainingKobo(c);
      patch = { ...patch, status: "ended", endedAt: at, refundedKobo: c.refundedKobo + left, reviewNote: note || c.reviewNote };
    } else {
      throw new HttpError(400, "Unknown action.");
    }
    if (Object.keys(patch).length) tx.update(ref, patch);
    tx.create(db.collection(AD_AUDIT).doc(), { campaignId: id, action, by: adminUid, at, note, ...(amountKobo ? { amountKobo } : {}) });
    return { ...c, ...patch } as AdCampaign;
  });
  return result;
}

/* ------------------------------- Serving -------------------------------- */

function tokenSecret(): string {
  const explicit = process.env.AD_TOKEN_SECRET;
  if (explicit && explicit.length >= 32) return explicit;
  const account = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (account) {
    // Derived from the service account's private key, which only the server holds.
    const key = (JSON.parse(account) as { private_key?: string }).private_key ?? account;
    return createHash("sha256").update("ileotaku-ads-v1:" + key).digest("hex");
  }
  if (process.env.NEXT_PUBLIC_FIREBASE_EMULATORS === "true" || process.env.ADS_TEST_SECRET === "1") return "local-emulator-ads-secret-not-for-production";
  throw new HttpError(503, "Ads aren't configured.");
}

export interface AdTokenPayload { c: string; cr: string; p: AdPlacement; v: string; n: string; t: number }

export function signAdToken(payload: AdTokenPayload, secret = tokenSecret()): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return body + "." + sig;
}

export function verifyAdToken(token: unknown, secret = tokenSecret()): AdTokenPayload | null {
  if (typeof token !== "string" || token.length > 600) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as AdTokenPayload;
    return typeof p.c === "string" && typeof p.n === "string" && typeof p.t === "number" ? p : null;
  } catch { return null; }
}

/** Anonymous viewers are keyed by a hash of their network address and browser, never stored raw. */
export function viewerKey(uid: string | null, request: Request): string {
  if (uid) return "u:" + uid;
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
  const ua = request.headers.get("user-agent") ?? "";
  return "a:" + createHash("sha256").update(ip + "|" + ua).digest("base64url").slice(0, 22);
}

function frequencyId(viewer: string, campaignId: string, day: string) {
  return createHash("sha256").update(`${viewer}|${campaignId}|${day}`).digest("base64url").slice(0, 32);
}

let activeCache: { at: number; campaigns: AdCampaign[] } | null = null;
const ACTIVE_TTL_MS = 30_000;
export function resetAdCache() { activeCache = null; }

async function activeCampaigns(db: Firestore): Promise<AdCampaign[]> {
  if (activeCache && Date.now() - activeCache.at < ACTIVE_TTL_MS) return activeCache.campaigns;
  const snap = await db.collection(AD_CAMPAIGNS).where("status", "==", "active").get();
  const campaigns = snap.docs.map((d) => toCampaign(d.id, d.data()));
  activeCache = { at: Date.now(), campaigns };
  return campaigns;
}

/**
 * Picks one paid ad for a slot, or null (the slot then shows an ÍléOtaku house promo).
 * Eligible: approved, in its schedule, has budget, under its daily limit, offered in this
 * placement, matching the page's genres when it targets genres, not the viewer's own campaign,
 * and not already shown to this viewer AD_FREQUENCY_CAP times today.
 */
export async function serveAd(
  db: Firestore, opts: { placement: AdPlacement; genres: string[]; viewer: string; viewerUid: string | null; exclude?: string[] },
  random = Math.random,
): Promise<ServedAd | null> {
  const now = Date.now();
  const day = adDayKey(now);
  const pageGenres = new Set(opts.genres);
  const pool = (await activeCampaigns(db)).filter((c) =>
    c.placements.includes(opts.placement) && c.creatives.length > 0 && c.ownerUid !== opts.viewerUid &&
    !opts.exclude?.includes(c.id) &&
    (c.genres.length === 0 || c.genres.some((g) => pageGenres.has(g))) &&
    deliveryBlocker(c, 0, now) === null);
  if (!pool.length) return null;
  const [dailySnaps, freqSnaps] = await Promise.all([
    db.getAll(...pool.map((c) => db.collection(AD_CAMPAIGNS).doc(c.id).collection("daily").doc(day))),
    db.getAll(...pool.map((c) => db.collection(AD_FREQUENCY).doc(frequencyId(opts.viewer, c.id, day)))),
  ]);
  const eligible = pool.filter((c, i) =>
    deliveryBlocker(c, num(dailySnaps[i].get("spendKobo")), now) === null &&
    num(freqSnaps[i].get("impressions")) < AD_FREQUENCY_CAP);
  if (!eligible.length) return null;
  // Genre-targeted campaigns that match the page win ties; otherwise an even rotation.
  const targeted = eligible.filter((c) => c.genres.length > 0);
  const choices = targeted.length && random() < 0.6 ? targeted : eligible;
  const campaign = choices[Math.floor(random() * choices.length)];
  const creative = campaign.creatives[Math.floor(random() * campaign.creatives.length)];
  const token = signAdToken({ c: campaign.id, cr: creative.id, p: opts.placement, v: opts.viewer, n: randomBytes(12).toString("base64url"), t: now });
  return { token, campaignId: campaign.id, placement: opts.placement, creative };
}

/* -------------------------------- Events -------------------------------- */

const IMPRESSION_WINDOW_MS = 15 * 60_000;
const CLICK_WINDOW_MS = 60 * 60_000;

export type AdEventResult = { counted: boolean; reason?: string; destinationUrl?: string };

/**
 * Records a viewable impression (the slot was at least half on screen for a full second) or a
 * click for a token from serveAd. Each token counts once per kind; a click only counts after its
 * impression did. Spend is taken from the campaign's budget in the same transaction, never past
 * what's left or the daily limit.
 */
export async function recordAdEvent(
  db: Firestore, token: unknown, kind: "impression" | "click", viewer: string, now = Date.now(),
): Promise<AdEventResult> {
  const p = verifyAdToken(token);
  if (!p) throw new HttpError(400, "Invalid ad.");
  if (p.v !== viewer) return { counted: false, reason: "viewer" };
  const age = now - p.t;
  if (age < 0 || age > (kind === "impression" ? IMPRESSION_WINDOW_MS : CLICK_WINDOW_MS)) return { counted: false, reason: "expired" };
  const day = adDayKey(now);
  const campaignRef = db.collection(AD_CAMPAIGNS).doc(p.c);
  const dailyRef = campaignRef.collection("daily").doc(day);
  const eventRef = db.collection(AD_EVENTS).doc(p.n);
  const freqRef = db.collection(AD_FREQUENCY).doc(frequencyId(viewer, p.c, day));

  return db.runTransaction(async (tx) => {
    const [campaignSnap, dailySnap, eventSnap, freqSnap] = await Promise.all([tx.get(campaignRef), tx.get(dailyRef), tx.get(eventRef), tx.get(freqRef)]);
    if (!campaignSnap.exists) return { counted: false, reason: "missing" };
    const c = toCampaign(p.c, campaignSnap.data()!);
    const creative = c.creatives.find((x) => x.id === p.cr);
    const event = eventSnap.exists ? eventSnap.data()! : null;
    const at = new Date(now).toISOString();

    if (kind === "impression") {
      if (event) return { counted: false, reason: "duplicate" };
      if (!creative) return { counted: false, reason: "missing" };
      if (num(freqSnap.get("impressions")) >= AD_FREQUENCY_CAP) {
        tx.create(eventRef, { c: p.c, at, impression: false, reason: "frequency", expiresAt: new Date(now + 2 * 86_400_000) });
        return { counted: false, reason: "frequency" };
      }
      const blocker = deliveryBlocker(c, num(dailySnap.get("spendKobo")), now);
      if (blocker) {
        tx.create(eventRef, { c: p.c, at, impression: false, reason: blocker, expiresAt: new Date(now + 2 * 86_400_000) });
        return { counted: false, reason: "budget" };
      }
      const cost = c.pricingModel === "cpm" ? unitCostKobo(c) : 0;
      tx.create(eventRef, { c: p.c, cr: p.cr, p: p.p, at, impression: true, clicked: false, expiresAt: new Date(now + 2 * 86_400_000) });
      tx.set(freqRef, { impressions: FieldValue.increment(1), day, expiresAt: new Date(now + 2 * 86_400_000) }, { merge: true });
      bump(tx, campaignRef, dailyRef, day, p.p, p.cr, { impressions: 1, clicks: 0, spendKobo: cost });
      return { counted: true };
    }

    // Click
    const destinationUrl = creative?.destinationUrl;
    if (!event || event.impression !== true) return { counted: false, reason: "no_impression", destinationUrl };
    if (event.clicked === true) return { counted: false, reason: "duplicate", destinationUrl };
    tx.update(eventRef, { clicked: true, clickedAt: at });
    if (num(freqSnap.get("clicks")) >= AD_CLICK_CAP) return { counted: false, reason: "frequency", destinationUrl };
    let cost = 0;
    if (c.pricingModel === "cpc") {
      // A click that would overspend is still sent to the advertiser, just not charged.
      const blocker = deliveryBlocker({ ...c, status: c.status === "paused" ? "active" : c.status }, num(dailySnap.get("spendKobo")), now);
      cost = blocker ? 0 : unitCostKobo(c);
    }
    tx.set(freqRef, { clicks: FieldValue.increment(1), day, expiresAt: new Date(now + 2 * 86_400_000) }, { merge: true });
    bump(tx, campaignRef, dailyRef, day, p.p, p.cr, { impressions: 0, clicks: 1, spendKobo: cost });
    return { counted: true, destinationUrl };
  });
}

function bump(
  tx: Transaction, campaignRef: FirebaseFirestore.DocumentReference, dailyRef: FirebaseFirestore.DocumentReference,
  day: string, placement: AdPlacement, creativeId: string, d: { impressions: number; clicks: number; spendKobo: number },
) {
  const inc = FieldValue.increment;
  tx.update(campaignRef, { impressions: inc(d.impressions), clicks: inc(d.clicks), spentKobo: inc(d.spendKobo) });
  tx.set(dailyRef, {
    date: day,
    impressions: inc(d.impressions), clicks: inc(d.clicks), spendKobo: inc(d.spendKobo),
    byPlacement: { [placement]: { impressions: inc(d.impressions), clicks: inc(d.clicks), spendKobo: inc(d.spendKobo) } },
    byCreative: { [creativeId]: { impressions: inc(d.impressions), clicks: inc(d.clicks), spendKobo: inc(d.spendKobo) } },
  }, { merge: true });
}

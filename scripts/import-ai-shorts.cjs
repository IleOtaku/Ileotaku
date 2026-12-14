#!/usr/bin/env node
"use strict";
/**
 * Seeds the AI Shorts feed with openly licensed AI-generated videos from
 * Wikimedia Commons, posted by a curator account ("IleOtaku Picks") with the
 * original maker, license and source in every caption. Videos play inside our
 * feed (hotlinked from upload.wikimedia.org); nothing is uploaded to our paid
 * storage, and the curator account cannot receive gifts or earnings.
 *
 * Only files whose Commons license is public domain, CC0, CC BY or CC BY-SA
 * pass. Deepfakes and videos that animate real people's photos are excluded,
 * as are titles naming well-known real people.
 *
 * Admins choose: the DRY RUN lists candidates, each with a short id
 * (commons-ai-…). Nothing is posted automatically: --apply imports ONLY the
 * ids passed in --include, and each must still pass every check.
 * Writing needs --apply --confirm-ai-shorts-import --include=<id>,<id> and
 * FIREBASE_SERVICE_ACCOUNT. Create-only: re-runs skip posts that exist.
 *
 * Options: --limit=<n> candidates to list (default 40, max 80).
 */
const crypto = require("node:crypto");
const { classifyLicense, collectFiles, fileDetails, pickVideoSource, plainText } = require("./lib/commons.cjs");

const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-ai-shorts-import");
const LIMIT_ARG = process.argv.find((a) => a.startsWith("--limit="));
const LIMIT = LIMIT_ARG ? Math.min(80, Math.max(1, Number(LIMIT_ARG.slice(8)) || 40)) : 40;
const INCLUDE = new Set((process.argv.find((a) => a.startsWith("--include="))?.slice(10) ?? "")
  .split(/[,\s|]+/).map((s) => s.trim()).filter(Boolean));
/** A maker can fill at most this many slots in the candidate list. */
const PER_MAKER = 2;
const PROJECT_ID = "ileotaku-17a2d";
if (APPLY && !CONFIRM) throw new Error("Explicit --confirm-ai-shorts-import required to write Firestore.");
if (APPLY && !INCLUDE.size) throw new Error("--apply needs --include=<id>,<id> chosen from a dry run; nothing is posted automatically.");

const ROOT_CATEGORY = "Category:AI-generated videos";
const CURATOR = { uid: "ileotaku-picks", displayName: "IleOtaku Picks", handle: "ileotakupicks" };
/** Subcategories never searched: deepfakes, animated photos of real people, politics. */
const EXCLUDED_SUBCATS = /deepfake|deep nostalgia|nostalgia|politic|election|propaganda|misinformation|hoax|people|persons|celebrit|nud|erotic|sex/i;
/** File titles never imported: real people, politics, religion, violence, deception or adult content. */
const EXCLUDED_TITLE = /deepfake|trump|biden|obama|putin|musk|zelensk|modi|pope|swift|kardashian|tinubu|buhari|maduro|king charles|queen|president|minister|government|gobierno|election|elecci|consulta|referend|campaign|propagand|murder|victim|killed|sentenc|court|trial|bible|jesus|christ|allah|church|mosque|relig|weapon|\bguns?\b|pistol|\barmas?\b|rifle|bomb|military|\bwar\b|guerra|nude|nsfw|erotic|\bsex|gore|fake news|hoax|misinformation/i;
/** A file in any of these Commons categories is never imported. */
const EXCLUDED_CATEGORY = /real people|people|persons|politic|propaganda|election|government|campaign|deepfake|crime|murder|court|trial|relig|christian|islam|bible|militar|weapon|war\b|advert|sexual|nud|misinformation|hoax/i;
const MIN_SECONDS = 2, MAX_SECONDS = 180;

/** Caption shown on the post (500-character limit, like posts made in the app). */
function caption({ title, artist, license }) {
  const name = title.replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "").replace(/[_]+/g, " ").trim();
  const by = artist ? ` Made by ${artist.slice(0, 80)}.` : "";
  return `${name.slice(0, 200)} 🤖${by} ${license}. Source: Wikimedia Commons. #AIshorts`.slice(0, 500);
}

/** Lowercased words and prefixes used by feed search (same shape as lib/feedSearch.ts). */
function searchTokens(text) {
  const words = String(text).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  const set = new Set(words.map((w) => w.slice(0, 10)));
  for (const w of words) for (let n = 2; n < Math.min(w.length, 11); n++) { if (set.size >= 200) break; set.add(w.slice(0, n)); }
  return [...set].slice(0, 200);
}

const postId = (title) => "commons-ai-" + crypto.createHash("sha1").update(title).digest("hex").slice(0, 16);

/** Why a video can't be used, or null. */
function rejectReason(title, info) {
  if (EXCLUDED_TITLE.test(title)) return "real person / unsafe title";
  if (!info) return "no file info";
  if (Array.isArray(info.categories) && info.categories.some((c) => EXCLUDED_CATEGORY.test(c))) return "unsafe category";
  if (!/^video\//i.test(String(info.mime))) return "not a video";
  const license = classifyLicense(info.extmetadata);
  if (!license.ok) return "license " + license.label;
  const seconds = Number(info.duration);
  if (Number.isFinite(seconds) && (seconds < MIN_SECONDS || seconds > MAX_SECONDS)) return "length " + Math.round(seconds) + "s";
  if (!pickVideoSource(info)) return "no playable source";
  return null;
}

function buildPost(title, info, createdAt) {
  const license = classifyLicense(info.extmetadata);
  const artist = plainText(info.extmetadata?.Artist?.value).slice(0, 120);
  const source = pickVideoSource(info);
  const content = caption({ title, artist, license: license.label });
  const seconds = Number(info.duration);
  const poster = typeof info.thumburl === "string" && info.thumburl.startsWith("https://upload.wikimedia.org/") ? info.thumburl : null;
  return {
    uid: CURATOR.uid, displayName: CURATOR.displayName, handle: CURATOR.handle,
    content, hashtags: ["aishorts"],
    searchTokens: searchTokens([content, "#aishorts", CURATOR.handle, CURATOR.displayName].join(" ")),
    type: "update", attachments: [], likes: [], commentCount: 0,
    isVerified: false, isPlatinum: false, isFoundingCreator: false, isPublisher: false, isFounder: false,
    verifiedType: null, isAdmin: false, disableDownloads: true, authorBirthday: null,
    mediaType: "video", videoUrl: source.url,
    ...(poster ? { videoPosterUrl: poster } : {}),
    ...(Number.isFinite(seconds) ? { videoDuration: Math.round(seconds) } : {}),
    aiGenerated: true, isDraft: false, boostLevel: 0, boostExpiresAt: null,
    forYouScore: 0, viewCount: 0, watchTime: 0, forYouEligible: true, createdAt,
    importedFrom: {
      provider: "wikimedia_commons", file: title, license: license.label, licenseUrl: license.url || null,
      artist: artist || null, sourceUrl: info.descriptionurl || null, mediaType: source.type,
    },
  };
}

async function findCandidates() {
  const { files, categories, skipped } = await collectFiles(ROOT_CATEGORY, { depth: 2, excludeSubcat: EXCLUDED_SUBCATS, max: 600 });
  console.log("Searched", categories.length, "categories;", files.length, "files.");
  if (skipped.length) console.log("Skipped categories:", skipped.join("; "));
  const details = await fileDetails(files, { video: true, width: 640 });
  const picks = [], reasons = {}, perMaker = new Map();
  for (const title of files) {
    const info = details.get(title);
    let reason = rejectReason(title, info);
    if (!reason && APPLY && !INCLUDE.has(postId(title))) reason = "not picked";
    if (!reason && !APPLY) {
      // Keep one prolific uploader from filling the whole list.
      const maker = plainText(info.extmetadata?.Artist?.value).toLowerCase() || "unknown";
      if ((perMaker.get(maker) ?? 0) >= PER_MAKER) reason = "maker already listed twice";
      else perMaker.set(maker, (perMaker.get(maker) ?? 0) + 1);
    }
    if (reason) { reasons[reason] = (reasons[reason] ?? 0) + 1; continue; }
    picks.push({ title, info });
  }
  // Long reasons ("length 2215s") are grouped so the summary stays readable.
  const grouped = {};
  for (const [r, n] of Object.entries(reasons)) { const k = r.startsWith("length ") ? "too short/long" : r; grouped[k] = (grouped[k] ?? 0) + n; }
  console.log("Rejected:", JSON.stringify(grouped));
  if (APPLY) {
    const found = new Set(picks.map((p) => postId(p.title)));
    for (const id of INCLUDE) if (!found.has(id)) console.warn("PICKED BUT NOT IMPORTABLE (missing or failed checks):", id);
  }
  return APPLY ? picks : picks.slice(0, LIMIT);
}

async function ensureCurator(db) {
  const ref = db.collection("users").doc(CURATOR.uid);
  if ((await ref.get()).exists) return "exists";
  const now = new Date().toISOString();
  const handle = db.collection("handles").doc(CURATOR.handle);
  if ((await handle.get()).exists) throw new Error("Handle @" + CURATOR.handle + " belongs to someone else.");
  const batch = db.batch();
  batch.create(ref, {
    uid: CURATOR.uid, displayName: CURATOR.displayName, displayNameLower: CURATOR.displayName.toLowerCase(),
    handle: CURATOR.handle, photoURL: "", bio: "Openly licensed AI shorts from around the web, credited to their makers.",
    role: "reader", tier: "free", coins: 0, paidCoins: 0, bonusCoins: 0,
    favorites: [], following: [], followers: [], isCreator: false, isAdmin: false, isPlatinum: false,
    isCuratorAccount: true, createdAt: now, updatedAt: now, lastActiveAt: now,
    hasSeenWelcomeTour: true, onboardingComplete: true, onboardingVersion: 1,
  });
  batch.create(handle, { uid: CURATOR.uid });
  await batch.commit();
  return "created";
}

async function main() {
  const picks = await findCandidates();
  for (const { title, info } of picks) {
    const license = classifyLicense(info.extmetadata);
    const source = pickVideoSource(info);
    console.log("PASS", postId(title), "|", title, "|", license.label, "|", plainText(info.extmetadata?.Artist?.value).slice(0, 60) || "unknown maker",
      "|", Number.isFinite(Number(info.duration)) ? Math.round(Number(info.duration)) + "s" : "?s", "|", source.type, source.height ?? "",
      "|", (info.categories ?? []).slice(0, 4).join(", "), "|", info.descriptionurl || source.url);
  }
  console.log(picks.length, APPLY ? "picked AI shorts ready (APPLY)" : "candidates (DRY RUN). To publish, pass their ids to import-ai-shorts.");
  if (!APPLY || !picks.length) return;
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!secret) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT.");
  const credential = JSON.parse(secret);
  if (credential.project_id !== PROJECT_ID) throw new Error("Wrong Firebase project.");
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = initializeApp({ credential: cert(credential) });
  try {
    const db = getFirestore(app);
    console.log("Curator account:", await ensureCurator(db));
    const base = Date.now();
    let created = 0;
    for (let i = 0; i < picks.length; i++) {
      const { title, info } = picks[i];
      const ref = db.collection("creatorFeed").doc(postId(title));
      // Spread over the last few hours so the tab doesn't show one identical timestamp.
      const createdAt = new Date(base - i * 7 * 60000).toISOString();
      try { await ref.create(buildPost(title, info, createdAt)); created++; }
      catch (error) { if (error.code === 6 || /already exists/i.test(error.message)) console.log("SKIP existing", title); else throw error; }
    }
    console.log("Created", created, "AI shorts.");
  } finally { await app.delete(); }
}

if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
module.exports = { rejectReason, buildPost, caption, searchTokens, postId, ensureCurator, CURATOR, EXCLUDED_SUBCATS, EXCLUDED_TITLE, EXCLUDED_CATEGORY };

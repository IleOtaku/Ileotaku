"use strict";
/**
 * Small, read-only Wikimedia Commons API client shared by the public-domain
 * comic and AI-short importers. Every decision about whether a file may be
 * re-hosted is made from Commons' own machine-readable license metadata,
 * never from a file name or a guess.
 *
 * Pure helpers (license, dates, text, source picking) are exported for tests.
 */
const API = "https://commons.wikimedia.org/w/api.php";
const USER_AGENT = process.env.COMMONS_USER_AGENT ||
  "IleOtakuLicensedImporter/1.0 (licensed media catalog; source attribution)";

/** Plain text from the HTML Commons puts in extmetadata values. */
function plainText(html) {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Classifies a file's license. Only licenses that allow commercial re-hosting
 * without modification restrictions pass: public domain, CC0, CC BY, CC BY-SA.
 * Anything non-commercial (NC), no-derivatives (ND), GFDL-only, fair use or
 * unknown is refused.
 */
function classifyLicense(extmetadata) {
  const short = plainText(extmetadata?.LicenseShortName?.value);
  const url = plainText(extmetadata?.LicenseUrl?.value);
  const label = short || "unknown";
  if (!short) return { ok: false, kind: null, label, url };
  if (/\bNC\b|non-?commercial|\bND\b|no-?deriv|fair use|non-free|GFDL|all rights reserved/i.test(short))
    return { ok: false, kind: null, label, url };
  if (/^(public domain|PD\b|PD-)/i.test(short)) return { ok: true, kind: "pd", label: "Public domain", url };
  if (/^CC0\b|^CC-?zero/i.test(short)) return { ok: true, kind: "cc0", label: "CC0", url };
  const by = /^CC[\s-]?BY[\s-]?(SA)?[\s-]?(\d\.\d)?/i.exec(short);
  if (by) {
    const kind = by[1] ? "by-sa" : "by";
    return { ok: true, kind, label: short.replace(/\s+/g, " "), url };
  }
  return { ok: false, kind: null, label, url };
}

/** Earliest plausible publication date for a file: a date in its title first, then DateTimeOriginal. */
function fileDate(title, extmetadata) {
  const fromText = (text) => {
    const s = String(text ?? "");
    const full = /(?<!\d)(1[89]\d\d|20[0-2]\d)[-_. ](0?[1-9]|1[0-2])[-_. ](0?[1-9]|[12]\d|3[01])(?!\d)/.exec(s);
    if (full) return `${full[1]}-${full[2].padStart(2, "0")}-${full[3].padStart(2, "0")}`;
    const year = /(?<!\d)(1[89]\d\d|20[0-2]\d)(?!\d)/.exec(s);
    return year ? `${year[1]}-00-00` : null;
  };
  return fromText(title) ?? fromText(plainText(extmetadata?.DateTimeOriginal?.value));
}

/**
 * Best playable source for a Commons video: an MP4 derivative (plays on every
 * browser, iPhones included) at or under 720p, else a WebM derivative at or
 * under 720p, else the original if it is WebM. Returns null when none fits.
 */
function pickVideoSource(info) {
  const derivatives = Array.isArray(info?.derivatives) ? info.derivatives : [];
  const fits = (d) => typeof d?.src === "string" && d.src.startsWith("https://upload.wikimedia.org/") &&
    (!Number.isFinite(Number(d.height)) || Number(d.height) <= 720);
  const byHeight = (a, b) => (Number(b.height) || 0) - (Number(a.height) || 0);
  const mp4 = derivatives.filter((d) => fits(d) && /^video\/mp4/i.test(String(d.type))).sort(byHeight)[0];
  if (mp4) return { url: mp4.src, type: "video/mp4", height: Number(mp4.height) || null };
  const webm = derivatives.filter((d) => fits(d) && /^video\/webm/i.test(String(d.type))).sort(byHeight)[0];
  if (webm) return { url: webm.src, type: "video/webm", height: Number(webm.height) || null };
  if (typeof info?.url === "string" && info.url.startsWith("https://upload.wikimedia.org/") && /^video\/webm/i.test(String(info.mime)))
    return { url: info.url, type: "video/webm", height: Number(info.height) || null };
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function apiGet(params) {
  const query = new URLSearchParams({ format: "json", formatversion: "2", maxlag: "5", ...params });
  let last = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(API + "?" + query.toString(), {
      headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(30000),
    });
    if (response.ok) {
      const json = await response.json();
      if (json.error?.code === "maxlag") { last = new Error("Commons is lagged"); await sleep(5000); continue; }
      if (json.error) throw new Error("Commons API error: " + json.error.code);
      return json;
    }
    last = new Error("Commons API HTTP " + response.status);
    if (response.status < 500 && response.status !== 429) break;
    await sleep(2000 * (attempt + 1));
  }
  throw last;
}

/** Members of a category: { files: [title], subcats: [title] }. */
async function categoryMembers(category, max = 1000) {
  const files = [], subcats = [];
  let cont = {};
  for (let page = 0; page < 20 && files.length + subcats.length < max; page++) {
    const json = await apiGet({ action: "query", list: "categorymembers", cmtitle: category,
      cmtype: "file|subcat", cmlimit: "500", ...cont });
    for (const m of json.query?.categorymembers ?? []) {
      if (m.ns === 6) files.push(m.title);
      else if (m.ns === 14) subcats.push(m.title);
    }
    if (!json.continue) break;
    cont = json.continue;
  }
  return { files, subcats };
}

/**
 * Files in a category and its subcategories down to `depth`, skipping any
 * subcategory whose name matches `excludeSubcat`. Deduplicated, in discovery order.
 */
async function collectFiles(category, { depth = 1, excludeSubcat = null, max = 1000 } = {}) {
  const seenCats = new Set(), seenFiles = new Set(), files = [], skipped = [];
  const queue = [{ title: category, level: 0 }];
  while (queue.length && files.length < max) {
    const { title, level } = queue.shift();
    if (seenCats.has(title)) continue;
    seenCats.add(title);
    let members;
    try { members = await categoryMembers(title, max); }
    catch (error) { skipped.push(title + " (" + error.message + ")"); continue; }
    for (const f of members.files) if (!seenFiles.has(f)) { seenFiles.add(f); files.push(f); }
    if (level < depth) for (const sub of members.subcats) {
      if (excludeSubcat && excludeSubcat.test(sub)) { skipped.push(sub + " (excluded)"); continue; }
      queue.push({ title: sub, level: level + 1 });
    }
  }
  return { files: files.slice(0, max), categories: [...seenCats], skipped };
}

/** imageinfo (or videoinfo, which adds transcoded derivatives) for up to 50 titles per request. */
async function fileDetails(titles, { video = false, width = 1600 } = {}) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const params = video
      ? { action: "query", titles: batch.join("|"), prop: "videoinfo",
          viprop: "url|size|mime|extmetadata|derivatives", viurlwidth: String(width) }
      : { action: "query", titles: batch.join("|"), prop: "imageinfo",
          iiprop: "url|size|mime|extmetadata", iiurlwidth: String(width) };
    const json = await apiGet(params);
    for (const page of json.query?.pages ?? []) {
      const info = (video ? page.videoinfo : page.imageinfo)?.[0];
      if (info) out.set(page.title, info);
    }
  }
  return out;
}

module.exports = {
  API, USER_AGENT, plainText, classifyLicense, fileDate, pickVideoSource,
  apiGet, categoryMembers, collectFiles, fileDetails,
};

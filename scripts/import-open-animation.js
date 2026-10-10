#!/usr/bin/env node
"use strict";
/**
 * Hand-curated open animation. Wikimedia Commons returns the actual media URL
 * and machine-readable reuse license; importer refuses anything not explicitly
 * CC BY. Never searches or scrapes commercial anime streaming platforms.
 *
 * DRY-RUN by default. Production: --apply --confirm-open-animation-import
 * Requires FIREBASE_SERVICE_ACCOUNT with Cloud Datastore User on the project.
 */
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-open-animation-import");
if (APPLY && !CONFIRM) throw new Error("Production writes require explicit confirmation.");

const FILMS = [
  { id: "open-spring-blender", filename: "Spring - Blender Open Movie.webm", title: "Spring",
    author: "Blender Animation Studio", synopsis: "A shepherd girl and her dog confront ancient spirits to preserve the cycle of life. An open animated short film by Blender Studio.", license: "CC BY 4.0", credit: "© Blender Foundation | cloud.blender.org/spring", source: "https://studio.blender.org/projects/spring/pages/about/" },
  { id: "open-sprite-fright-blender", filename: "Sprite Fright - Blender Open Movie-full movie.webm", title: "Sprite Fright",
    author: "Blender Studio", synopsis: "A group of teenagers encounters an unexpected force in an enchanted forest. Independent Blender open animated short.", license: "CC BY 4.0", credit: "© Blender Foundation | studio.blender.org", source: "https://studio.blender.org/projects/sprite-fright/pages/about/" },
  { id: "open-sintel-blender", filename: "Sintel movie 4K.webm", title: "Sintel",
    author: "Blender Foundation / Durian Open Movie Project", synopsis: "A young woman searches a fantastical world for a lost dragon. A freely reusable independent fantasy animation.", license: "CC BY 3.0", credit: "© Blender Foundation / Durian Open Movie Project | durian.blender.org", source: "https://durian.blender.org/about/" },
];
const LICENSE_BASE = "https://creativecommons.org/licenses/by/";

async function fileInfo(entry) {
  const query = new URLSearchParams({ action: "query", titles: "File:" + entry.filename,
    prop: "imageinfo", iiprop: "url|extmetadata|mime|size", iiurlwidth: "960",
    format: "json", formatversion: "2" });
  const response = await fetch("https://commons.wikimedia.org/w/api.php?" + query.toString(),
    { headers: { "User-Agent": "IleOtakuLicensedImporter/1.0 (licensed media catalog; source attribution)" } });
  if (!response.ok) throw new Error(entry.title + ": Commons API HTTP " + response.status);
  const json = await response.json();
  const details = json.query?.pages?.[0]?.imageinfo?.[0];
  const short = String(details?.extmetadata?.LicenseShortName?.value || "").replace(/<[^>]+>/g, "");
  const version = entry.license === "CC BY 3.0" ? "3.0" : "4.0";
  if (!details?.url?.startsWith("https://upload.wikimedia.org/") ||
      !/^video\/(webm|ogg)/.test(String(details.mime || "")) ||
      !new RegExp("CC.?BY.?"+version.replace(".", "\\.")).test(short.replace(/\s+/g,"")) ||
      !details.thumburl?.startsWith("https://")) {
    throw new Error(entry.title + ": media/licensing could not be verified; refused import (" + short + ").");
  }
  return { url: details.url, poster: details.thumburl, sourceLicense: LICENSE_BASE + version + "/" };
}
async function run() {
  const checked = [];
  for (const film of FILMS) {
    const media = await fileInfo(film);
    checked.push({ film, media });
    console.log("VERIFIED", film.title, film.license, film.source, media.url);
  }
  if (!APPLY) { console.log("DRY RUN ONLY. No Firestore writes."); return; }
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!secret) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT.");
  const creds = JSON.parse(secret);
  if (creds.project_id !== "ileotaku-17a2d") throw new Error("Refusing to import into unexpected Firebase project.");
  const app = initializeApp({ credential: cert(creds) });
  try {
    const db = getFirestore(app);
    for (const { film, media } of checked) {
      const ref = db.collection("animationSeries").doc(film.id);
      const existing = await ref.get();
      if (existing.exists) { console.log("SKIP existing:", film.id); continue; }
      const time = new Date().toISOString();
      const batch = db.batch();
      batch.create(ref, {
        title: film.title, synopsis: film.synopsis, authorId: "open-license-library",
        creatorName: film.author, posterUrl: media.poster, source: "open_license",
        status: "approved", rightsBasis: "cc-by",
        rightsEvidenceUrl: film.source, license: film.license,
        licenseUrl: media.sourceLicense, attribution: film.credit,
        createdAt: time, updatedAt: time, reviewedBy: "licensed-importer",
        monetizationEnabled: false,
      });
      batch.create(ref.collection("episodes").doc("episode-0001"), {
        title: film.title + " · Full Film", seriesId: film.id, authorId: "open-license-library",
        episodeNumber: 1, videoUrl: media.url, posterUrl: media.poster,
        sourceUrl: "https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(film.filename),
        status: "approved", coins: 0, rightsEvidenceUrl: film.source,
        attribution: film.credit, createdAt: time, reviewedBy: "licensed-importer",
      });
      await batch.commit();
      console.log("IMPORTED", film.id);
    }
    console.log("Open licensed animation import complete.");
  } finally { await app.delete(); }
}
run().catch(error => { console.error("Open animation import refused:", error.message); process.exitCode=1; });

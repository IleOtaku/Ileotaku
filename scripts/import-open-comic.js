#!/usr/bin/env node
"use strict";
/**
 * Imports the openly licensed Pepper&Carrot comic from its official episode
 * index, without scraping manga publishers, bypassing paywalls or using
 * MangaDex's non-commercial API on a monetized site.
 *
 * Safe default: dry-run ONLY. --apply requires FIREBASE_SERVICE_ACCOUNT
 * and explicit --confirm-open-comic-import. Images are hotlinked from the
 * author's official downloadable low-resolution files.
 *
 * Source: https://www.peppercarrot.com/
 * License: https://creativecommons.org/licenses/by/4.0/
 * © David Revoy; translation contributors credited on each episode page.
 */
// Firebase Admin is loaded only for explicitly confirmed imports.
// A dry run needs no credentials or installed Firebase dependencies.
const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-open-comic-import");
const LIMIT_ARG = process.argv.find(arg => arg.startsWith("--limit="));
// Every English episode the author has published; --limit=N only narrows a dry run.
const LIMIT = LIMIT_ARG ? Math.min(200, Math.max(1, Number(LIMIT_ARG.slice(8)) || 200)) : null;
const ORIGIN = "https://www.peppercarrot.com";
const INDEX_URL = "https://peppercarrot.com/0_sources/episodes.json";
const SERIES_ID = "open-pepper-carrot";
const ATTRIBUTION = "Pepper&Carrot by David Revoy; English translation contributors credited in the artwork. Licensed CC BY 4.0.";
if (APPLY && !CONFIRM) throw new Error("Explicit --confirm-open-comic-import required to write Firestore.");

function parseEpisode(item) {
  if (!item || typeof item.name !== "string" ||
      !/^ep[0-9]{2}_[A-Za-z0-9-]+$/.test(item.name) ||
      !Array.isArray(item.translated_languages) || !item.translated_languages.includes("en") ||
      !Number.isInteger(item.total_pages) || item.total_pages < 1 || item.total_pages > 60) return null;
  const number = Number(item.name.slice(2, 4));
  const title = item.name.replace(/^ep\d+_/, "").replaceAll("-", " ");
  const root = `https://peppercarrot.com/0_sources/${item.name}/low-res/en_Pepper-and-Carrot_by-David-Revoy_E${String(number).padStart(2, "0")}`;
  return {
    chapterNumber: number,
    title,
    cover: root + ".jpg",
    images: Array.from({ length: item.total_pages + 1 }, (_, page) => root + "P" + String(page).padStart(2, "0") + ".jpg"),
    source: ORIGIN + "/en/webcomics/index.html",
  };
}
async function fetchEpisodes() {
  const res = await fetch(INDEX_URL, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error("Official comic API returned " + res.status);
  const index = await res.json();
  if (!Array.isArray(index)) throw new Error("Official episode index is invalid");
  const all = index.map(parseEpisode).filter(Boolean).sort((a,b) => a.chapterNumber - b.chapterNumber);
  const episodes = LIMIT ? all.slice(0, LIMIT) : all;
  if (episodes.length < Math.min(LIMIT ?? 39, 39)) throw new Error("Only " + episodes.length + " English episodes found.");
  return episodes;
}
async function verifyImage(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.hostname !== "peppercarrot.com" || !u.pathname.startsWith("/0_sources/"))
    throw new Error("Untrusted image host");
  const head = await fetch(u, { method: "HEAD", signal: AbortSignal.timeout(15000) });
  if (!head.ok || !head.headers.get("content-type")?.startsWith("image/"))
    throw new Error("Official art missing: " + u.pathname + " [" + head.status + "]");
}
async function main() {
  const episodes = await fetchEpisodes();
  // A dry run validates real artwork, not just a JSON list of expected URLs.
  for (const chapter of episodes) {
    await verifyImage(chapter.cover);
    await verifyImage(chapter.images[0]);
    await verifyImage(chapter.images[chapter.images.length - 1]);
    console.log("PASS", chapter.chapterNumber, chapter.title, chapter.images.length, "pages");
  }
  console.log("Verified", episodes.length, "episodes /", episodes.reduce((n,c)=>n+c.images.length,0), "pages", APPLY ? "APPLY" : "DRY RUN");
  if (!APPLY) return;
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!secret) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT.");
  const credential = JSON.parse(secret);
  if (credential.project_id !== "ileotaku-17a2d") throw new Error("Wrong Firebase project.");
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = initializeApp({ credential: cert(credential) });
  try {
    const db = getFirestore(app);
    const work = db.collection("publishedSeries").doc(SERIES_ID);
    const now = new Date().toISOString();
    const seriesParent = db.collection("series").doc(SERIES_ID);
    if ((await work.get()).exists) {
      // Already on the site: add only the episodes published since, never touching existing ones.
      const missing = [];
      for (const chapter of episodes) {
        const ref = seriesParent.collection("chapters").doc("episode-" + String(chapter.chapterNumber).padStart(2,"0"));
        if (!(await ref.get()).exists) missing.push({ ref, chapter });
      }
      if (!missing.length) { console.log("Pepper&Carrot is up to date: no new episodes."); return; }
      const batch = db.batch();
      for (const { ref, chapter } of missing) batch.create(ref, {
        chapterNumber: chapter.chapterNumber, title: chapter.title, images: chapter.images, content: "", coinPrice: 0,
        status: "published", publishedAt: now, license: "CC BY 4.0", sourceURL: chapter.source,
      });
      const total = (await seriesParent.collection("chapters").count().get()).data().count + missing.length;
      batch.update(work, { chapterCount: total, updatedAt: now, lastChapterAt: now });
      await batch.commit();
      console.log("Added", missing.length, "new Pepper&Carrot episodes.");
      return;
    }
    try {
      const batch = db.batch();
      for (const chapter of episodes) {
        batch.create(seriesParent.collection("chapters").doc("episode-" + String(chapter.chapterNumber).padStart(2,"0")), {
          chapterNumber: chapter.chapterNumber, title: chapter.title,
          images: chapter.images, content: "", coinPrice: 0, status: "published", publishedAt: now,
          license: "CC BY 4.0", sourceURL: chapter.source,
        });
      }
      await batch.commit();
      await work.create({
        title: "Pepper&Carrot", authorId: "", authorName: "David Revoy",
        description: "An openly licensed fantasy webcomic by David Revoy. Free chapters with full creator and translation credits.",
        coverImage: episodes[0].cover, genres: ["Fantasy", "Comedy"], source: "open_license",
        format: "comic", language: "English", contentRating: "Everyone", ageRating: "G",
        isClassic: false, isPublicDomain: false, creatorPayoutsEnabled: false,
        license: "CC BY 4.0", licenseURL: "https://creativecommons.org/licenses/by/4.0/",
        originalSourceURL: "https://www.peppercarrot.com/", attribution: ATTRIBUTION,
        updateSchedule: "Complete", chapterCount: episodes.length,
        totalReads: 0, totalBookmarks: 0, averageRating: 0, publishedAt: now,
      });
    } catch (error) {
      await db.recursiveDelete(seriesParent).catch(() => {});
      throw error;
    }
    console.log("Imported", SERIES_ID, "with proper license attribution and 0-coin chapters.");
  } finally { await app.delete(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

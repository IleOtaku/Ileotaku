#!/usr/bin/env node
"use strict";
/** Read-only verification of the actual Firestore Classics import.
 * Never mutates production. Requires the existing Firebase Admin credentials.
 */
const { initializeApp, cert, applicationDefault } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const REQUIRED_COUNT = 50;
async function main() {
  const json = process.env.FIREBASE_SERVICE_ACCOUNT;
  const app = initializeApp({
    credential: json ? cert(JSON.parse(json)) : applicationDefault(),
  });
  try {
    const db = getFirestore(app);
    const snap = await db.collection("publishedSeries").where("isClassic", "==", true).get();
    const works = snap.docs.filter(doc => doc.data().source === "public_domain" && doc.data().format === "prose");
    console.log("Imported public-domain prose titles:", works.length);
    if (works.length < REQUIRED_COUNT) throw new Error("Expected at least " + REQUIRED_COUNT + " Classics, found " + works.length);
    const sample = works.slice().sort((a, b) => a.id.localeCompare(b.id)).slice(0, 5);
    for (const series of sample) {
      const info = series.data();
      if (!Number.isInteger(info.chapterCount) || info.chapterCount < 1 || !info.coverImage)
        throw new Error("Incomplete metadata for " + series.id);
      const chapterRef = db.collection("series").doc(series.id).collection("chapters");
      const first = await chapterRef.doc("chapter-0001").get();
      const last = await chapterRef.doc("chapter-" + String(info.chapterCount).padStart(4, "0")).get();
      if (!first.exists || !last.exists) throw new Error("Missing chapter document for " + series.id);
      for (const chapter of [first.data(), last.data()]) {
        if (chapter.status !== "published" || !chapter.content?.trim() || chapter.coinPrice !== 0)
          throw new Error("Unreadable or paid Classic chapter for " + series.id);
      }
      console.log("Verified:", series.id, info.title, info.chapterCount, "chapters");
    }
    console.log("Classics Firestore audit passed:", works.length, "imported books; 5 first/last chapter checks.");
  } finally { await app.delete(); }
}
main().catch(error => { console.error("Classics audit failed:", error.message); process.exitCode = 1; });

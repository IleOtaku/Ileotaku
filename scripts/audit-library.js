#!/usr/bin/env node
"use strict";
/**
 * Read-only production library inventory. This is NOT a dry-run importer:
 * it reports actual publishedSeries records and a quick first-chapter sample.
 * No writes, no passwords and no private keys in the output.
 */
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

async function main() {
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!secret) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT");
  const credential = JSON.parse(secret);
  if (credential.project_id !== "ileotaku-17a2d") throw new Error("Wrong Firebase project");
  const app = initializeApp({ credential: cert(credential) });
  try {
    const db = getFirestore(app);
    const [classics, comics, total] = await Promise.all([
      db.collection("publishedSeries").where("isClassic", "==", true).get(),
      db.collection("publishedSeries").where("source", "==", "open_license").get(),
      db.collection("publishedSeries").count().get(),
    ]);
    const publicClassics = classics.docs.filter(doc =>
      doc.data().source === "public_domain" &&
      doc.data().format === "prose" && doc.data().isHidden !== true);
    const publicComics = comics.docs.filter(doc =>
      doc.data().isHidden !== true && Boolean(doc.data().licenseURL));
    console.log("===== ÍléOtaku production library =====");
    console.log("Published work records:", total.data().count);
    console.log("Imported public-domain prose:", publicClassics.length);
    console.log("Imported open-licensed comics:", publicComics.length);
    const examples = [...publicClassics.slice(0, 3), ...publicComics.slice(0, 3)];
    for (const item of examples) {
      const d = item.data();
      const chapters = await db.collection("series").doc(item.id)
        .collection("chapters").limit(1).get();
      console.log(item.id, JSON.stringify(String(d.title || "Untitled")),
        "chapters declared:", Number(d.chapterCount || 0),
        "first chapter found:", !chapters.empty);
    }
    console.log("Inventory complete (read-only).");
  } finally {
    await app.delete();
  }
}
main().catch(err => { console.error("Library status failed:", err.message); process.exitCode = 1; });

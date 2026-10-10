#!/usr/bin/env node
"use strict";
/**
 * Read-only chapter storage diagnostic for one series ID.
 * Never prints chapter content, paid media URLs, user data or secrets.
 */
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

const bookId = process.env.BOOK_ID || process.argv[2] || "";
if (!/^[A-Za-z0-9_-]{1,160}$/.test(bookId)) {
  console.error("Provide a valid BOOK_ID in Firebase release operations.");
  process.exit(1);
}

async function run() {
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!secret) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT.");
  const credentials = JSON.parse(secret);
  if (credentials.project_id !== "ileotaku-17a2d") throw new Error("Wrong Firebase project.");
  const app = initializeApp({ credential: cert(credentials) });
  try {
    const db = getFirestore(app);
    const [published, creator, stored, draft] = await Promise.all([
      db.collection("publishedSeries").doc(bookId).get(),
      db.collection("creatorWorks").doc(bookId).get(),
      db.collection("series").doc(bookId).collection("chapters").select("chapterNumber", "status", "wordCount").get(),
      db.collection("series").doc(bookId).collection("draftChapters").count().get(),
    ]);
    console.log("===== Read-only ÍléOtaku chapter inspection =====");
    console.log("Series ID:", bookId);
    console.log("Published series record exists:", published.exists);
    console.log("Creator work record exists:", creator.exists);
    console.log("Published series chapterCount:", published.exists ? published.data().chapterCount ?? 0 : "missing");
    console.log("Published series totalWordCount:", published.exists ? published.data().totalWordCount ?? 0 : "missing");
    console.log("Creator work chapterCount:", creator.exists ? creator.data().chapterCount ?? 0 : "missing");
    const publishedDocs = stored.docs.filter(doc => doc.data().status !== "draft");
    const drafts = stored.size - publishedDocs.length;
    console.log("Actual stored chapter documents:", stored.size);
    console.log("Publicly eligible chapter documents:", publishedDocs.length);
    console.log("Chapters marked draft:", drafts);
    console.log("Separate draftChapters records:", draft.data().count);
    const numbers = publishedDocs.map(doc => doc.data().chapterNumber);
    console.log("Public chapter numbers:", numbers.sort((a,b)=>a-b).slice(0,120).join(", ") || "(none)");
    if (published.exists && Number(published.data().chapterCount || 0) !== publishedDocs.length) {
      console.warn("MISMATCH: Summary chapterCount does not match stored published chapters.");
      console.warn("Do not overwrite chapterCount or publish new chapters until backups and collection paths are investigated.");
    }
    if (stored.empty) {
      console.warn("No documents under series/{bookId}/chapters. Check old storage, creator drafts and backups before changes.");
    }
    console.log("Diagnostic finished without modifying documents.");
  } finally { await app.delete(); }
}
run().catch(error => {
  const message = String(error?.message || error);
  if (String(error?.code) === "7" || /PERMISSION_DENIED|insufficient permissions/i.test(message)) {
    console.error("Chapter diagnostic failed: Firestore data read denied by IAM.");
    console.error("Grant the service account's client_email Cloud Datastore Viewer (roles/datastore.viewer) on ileotaku-17a2d and rerun.");
  } else {
    console.error("Chapter diagnostic failed:", message);
  }
  process.exitCode = 1;
});

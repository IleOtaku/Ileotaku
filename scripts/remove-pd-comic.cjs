#!/usr/bin/env node
"use strict";
/**
 * Removes a public-domain comic that import-public-domain-comics.cjs added,
 * together with everything on the site that points at it, so it disappears
 * completely rather than leaving broken links behind.
 *
 * Safety:
 *  - Only the ids in REMOVABLE can be named, and each must also appear in the
 *    importer's REMOVED_WORKS so it can never be re-imported by accident.
 *  - The publishedSeries document must have been written by the importer
 *    (source "public_domain", isPublicDomain true, no authorId). A creator's
 *    own upload can never match, even with a mistyped id.
 *  - Dry run by default. Deleting needs --apply --confirm-pd-comic-remove.
 *
 * What is deleted for the work id:
 *  - publishedSeries/{id}; series/{id} with its chapters, ratings and comments;
 *    bookmarks/{id}; analytics/{id}
 *  - users/{uid}/seriesProgress/{id}, users/{uid}/seriesSubscriptions/{id}
 *    and users/{uid}/history entries for it
 *  - the id inside users.readingList and users.favorites
 *
 * Usage: node scripts/remove-pd-comic.cjs --work=pd-hokusai-manga [--apply --confirm-pd-comic-remove]
 */
const { REMOVED_WORKS } = require("./import-public-domain-comics.cjs");

const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-pd-comic-remove");
const WORK = process.argv.find((a) => a.startsWith("--work="))?.slice(7) || "";
if (APPLY && !CONFIRM) throw new Error("Removing a comic requires --confirm-pd-comic-remove.");

const REMOVABLE = new Set(["pd-hokusai-manga"]);

function assertRemovable(id) {
  if (!REMOVABLE.has(id)) throw new Error(`"${id}" is not on the removable list.`);
  if (!REMOVED_WORKS.includes(id)) throw new Error(`"${id}" must be in the importer's REMOVED_WORKS first.`);
}

/** True only for documents the public-domain importer wrote. */
function isImportedPublicDomain(data) {
  return Boolean(data) && data.source === "public_domain" && data.isPublicDomain === true && !data.authorId;
}

async function removeWork(db, FieldValue, id, apply) {
  assertRemovable(id);
  const log = (...a) => console.log(apply ? "REMOVING" : "WOULD REMOVE", ...a);
  const summary = { series: 0, chapters: 0, userDocs: 0, userArrays: 0 };

  const ref = db.collection("publishedSeries").doc(id);
  const snap = await ref.get();
  if (snap.exists) {
    if (!isImportedPublicDomain(snap.data())) throw new Error(`publishedSeries/${id} was not written by the public-domain importer; refusing.`);
    log(`publishedSeries/${id} "${snap.data().title}"`);
    summary.series = 1;
  } else {
    console.log(`publishedSeries/${id} is already gone; cleaning up anything left behind.`);
  }

  const chapters = await db.collection("series").doc(id).collection("chapters").count().get();
  summary.chapters = chapters.data().count;
  log(`series/${id} with ${summary.chapters} chapter(s), ratings and comments`);
  log(`bookmarks/${id} and analytics/${id}`);
  if (apply) {
    for (const top of ["series", "bookmarks", "analytics"]) await db.recursiveDelete(db.collection(top).doc(id));
    if (snap.exists) await ref.delete();
  }

  // Per-user references.
  const userRefs = [];
  const subs = await db.collectionGroup("seriesSubscriptions").where("workId", "==", id).get();
  subs.forEach((d) => userRefs.push(d.ref));
  // seriesProgress is keyed by the work id and history has no collection-group
  // index on mangaId, so both are scanned (ids/one field only) and filtered here.
  for await (const d of db.collectionGroup("seriesProgress").select().stream()) if (d.id === id) userRefs.push(d.ref);
  for await (const d of db.collectionGroup("history").select("mangaId").stream()) if (d.get("mangaId") === id) userRefs.push(d.ref);
  summary.userDocs = userRefs.length;
  log(`${userRefs.length} reader progress / subscription / history document(s)`);
  if (apply) {
    for (let i = 0; i < userRefs.length; i += 400) {
      const batch = db.batch();
      userRefs.slice(i, i + 400).forEach((r) => batch.delete(r));
      await batch.commit();
    }
  }

  const owners = new Map();
  for (const field of ["readingList", "favorites"]) {
    const q = await db.collection("users").where(field, "array-contains", id).get();
    q.forEach((d) => owners.set(d.id, d.ref));
  }
  summary.userArrays = owners.size;
  log(`the id from ${owners.size} user library / favourites list(s)`);
  if (apply) {
    for (const r of owners.values()) await r.update({ readingList: FieldValue.arrayRemove(id), favorites: FieldValue.arrayRemove(id) });
  }
  return summary;
}

async function run() {
  if (!WORK) throw new Error("Pass --work=<id>.");
  assertRemovable(WORK);
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getFirestore, FieldValue } = require("firebase-admin/firestore");
  let app;
  if (process.argv.includes("--emulator")) {
    if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("--emulator needs FIRESTORE_EMULATOR_HOST.");
    app = initializeApp({ projectId: "demo-ileotaku" });
  } else {
    const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!secret) throw new Error("FIREBASE_SERVICE_ACCOUNT is missing.");
    const account = JSON.parse(secret);
    if (account.project_id !== "ileotaku-17a2d") throw new Error("Refusing wrong Firebase project.");
    app = initializeApp({ credential: cert(account) });
  }
  try {
    const summary = await removeWork(getFirestore(app), FieldValue, WORK, APPLY);
    console.log(JSON.stringify(summary));
    console.log(APPLY ? `Removed ${WORK}.` : "DRY RUN ONLY - nothing deleted");
  } finally { await app.delete(); }
}

if (require.main === module) run().catch((error) => { console.error("Removal refused:", error.message); process.exitCode = 1; });
module.exports = { REMOVABLE, isImportedPublicDomain, assertRemovable, removeWork };

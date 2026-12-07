#!/usr/bin/env node
"use strict";
/**
 * Removes the animation titles that were added by the old importers
 * (import-open-animation.js / the first import-official-free-anime.js) so the
 * Screen catalogue can be rebuilt from verified official channels.
 *
 * Safety:
 *  - Only the explicit IDs below are touched.
 *  - A document is deleted only if it was written by an importer
 *    (reviewedBy licensed-importer / official-link-curator). Creator uploads
 *    can never match, even if an ID were mistyped.
 *  - Dry run by default. Deleting needs --apply --confirm-remove-imported.
 *  - Deletes the series document and its episodes subcollection only.
 *    Moderation audit, reports and watch receipts are kept as history.
 */
const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-remove-imported");
if (APPLY && !CONFIRM) throw new Error("Removing imported titles requires explicit confirmation.");

const IMPORTED_IDS = [
  "open-spring-blender",
  "open-sprite-fright-blender",
  "open-sintel-blender",
  "open-morevna-anime",
  "official-god-mars-tms",
  "official-tsukumogami-tms",
  "official-gutsy-frog-tms",
];
const IMPORTER_REVIEWERS = new Set(["licensed-importer", "official-link-curator"]);

async function run() {
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  let app;
  if (process.argv.includes("--emulator")) {
    // Local testing only: a demo project on the Firestore emulator, never production.
    if (!process.env.FIRESTORE_EMULATOR_HOST) throw Error("--emulator needs FIRESTORE_EMULATOR_HOST.");
    app = initializeApp({ projectId: "demo-ileotaku" });
  } else {
    const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!secret) throw Error("FIREBASE_SERVICE_ACCOUNT is missing.");
    const account = JSON.parse(secret);
    if (account.project_id !== "ileotaku-17a2d") throw Error("Refusing wrong Firebase project.");
    app = initializeApp({ credential: cert(account) });
  }
  try {
    const db = getFirestore(app);
    let removed = 0;
    for (const id of IMPORTED_IDS) {
      const ref = db.collection("animationSeries").doc(id);
      const snap = await ref.get();
      if (!snap.exists) { console.log("ABSENT", id); continue; }
      const data = snap.data() || {};
      if (!IMPORTER_REVIEWERS.has(String(data.reviewedBy || ""))) {
        console.log("KEEP (not written by an importer)", id, "reviewedBy=" + data.reviewedBy);
        continue;
      }
      const episodes = await ref.collection("episodes").count().get();
      console.log((APPLY ? "REMOVING " : "WOULD REMOVE ") + id + ' "' + data.title + '" with ' + episodes.data().count + " episode(s)");
      if (APPLY) { await db.recursiveDelete(ref); removed++; }
    }
    console.log(APPLY ? "Removed " + removed + " imported title(s)." : "DRY RUN ONLY - nothing deleted");
  } finally { await app.delete(); }
}
run().catch((error) => { console.error("Removal refused:", error.message); process.exitCode = 1; });

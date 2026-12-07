#!/usr/bin/env node
"use strict";
/**
 * Gives feed posts made before feed search their `searchTokens` (lib/feedSearch.ts), so search
 * finds old videos by caption, sound and creator, not only by hashtag.
 *
 * Dry run by default (counts what would change). Writing needs
 * --apply --confirm-search-backfill. Only the searchTokens field is ever written, and only when
 * it differs. --emulator runs against the local demo project.
 */
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-search-backfill");
if (APPLY && !CONFIRM) throw new Error("Writing search tokens requires --confirm-search-backfill.");

function loadFeedSearch() {
  const file = path.join(__dirname, "..", "lib", "feedSearch.ts");
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, require);
  return mod.exports;
}

async function run() {
  const { postSearchTokens } = loadFeedSearch();
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getFirestore, FieldPath } = require("firebase-admin/firestore");
  let app;
  if (process.argv.includes("--emulator")) {
    if (!process.env.FIRESTORE_EMULATOR_HOST) throw Error("--emulator needs FIRESTORE_EMULATOR_HOST.");
    app = initializeApp({ projectId: "demo-ileotaku" });
  } else {
    const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!secret) throw Error("FIREBASE_SERVICE_ACCOUNT is missing.");
    const account = JSON.parse(secret);
    if (account.project_id !== "ileotaku-17a2d") throw Error("Refusing wrong Firebase project.");
    app = initializeApp({ credential: cert(account) });
  }
  const db = getFirestore(app);
  let scanned = 0, changed = 0, last = null;
  for (;;) {
    let q = db.collection("creatorFeed").orderBy(FieldPath.documentId()).limit(300);
    if (last) q = q.startAfter(last);
    const page = await q.get();
    if (page.empty) break;
    const batch = db.batch();
    let writes = 0;
    for (const d of page.docs) {
      scanned++;
      const p = d.data();
      const tokens = postSearchTokens(p);
      const current = Array.isArray(p.searchTokens) ? p.searchTokens : [];
      if (current.length === tokens.length && current.every((t, i) => t === tokens[i])) continue;
      changed++;
      if (APPLY) { batch.update(d.ref, { searchTokens: tokens }); writes++; }
    }
    if (writes) await batch.commit();
    last = page.docs[page.docs.length - 1];
  }
  console.log(`${APPLY ? "Updated" : "Would update"} search tokens on ${changed} of ${scanned} feed posts.`);
}

if (require.main === module) run().catch((e) => { console.error(e.message || e); process.exit(1); });

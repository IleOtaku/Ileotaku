"use strict";
// Creator monetisation against the Firestore emulator: the audience counts each person once and
// never the author; a creator turns monetisation on only after every check passes; the status the
// server reads comes from the record, not the profile.
// Run: firebase emulators:exec --only firestore --project demo-ileotaku "node scripts/test-creator-monetization-server.cjs"
const assert = require("node:assert/strict");
require("./lib/ts-require.cjs");
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-ileotaku";
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error("Run under the Firestore emulator."); process.exit(1); }
const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
if (!getApps().length) initializeApp({ projectId: "demo-ileotaku" });
const db = getFirestore();
const S = require("../lib/server/monetization.ts");

(async () => {
  for (const c of ["users", "creatorMonetization", "creatorAudience"]) {
    const snap = await db.collection(c).get();
    await Promise.all(snap.docs.map((d) => db.recursiveDelete(d.ref)));
  }
  const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const profile = { isCreator: true, isVerified: true, verifiedType: "creator", createdAt: old, followers: Array.from({ length: 99 }, (_, i) => "f" + i) };
  await db.collection("users").doc("ada").set(profile);

  // Audience: once per person, never the author.
  assert.equal(await S.countAudience(db, "ada", "ada", "chapter"), false);
  assert.equal(await S.countAudience(db, "ada", "r1", "chapter"), true);
  assert.equal(await S.countAudience(db, "ada", "r1", "video"), false, "a person counts once, whatever they did");
  await Promise.all(Array.from({ length: 98 }, (_, i) => S.countAudience(db, "ada", "p" + i, "episode")));
  assert.equal((await db.collection("creatorAudience").doc("ada").get()).data().count, 99);

  let st = await S.monetizationStatus(db, "ada", profile);
  assert.equal(st.eligible, false);
  assert.deepEqual(st.checks.filter((c) => !c.met).map((c) => c.id).sort(), ["audience", "followers"]);
  await S.countAudience(db, "ada", "p-last", "video");
  const more = { ...profile, followers: [...profile.followers, "f99", "ada"] }; // self-follow doesn't count
  st = await S.monetizationStatus(db, "ada", more);
  assert.equal(st.evidence.followers, 100);
  assert.equal(st.eligible, true);
  assert.equal(st.active, false);

  // The server reads the record: a forged profile flag isn't monetisation.
  assert.equal((await S.profileWithMonetization(db, "ada", { ...more, monetized: true })).monetized, false);
  await db.collection("creatorMonetization").doc("ada").set({ status: "active" });
  assert.equal((await S.profileWithMonetization(db, "ada", more)).monetized, true);
  assert.equal((await S.monetizationStatus(db, "ada", more)).active, true);
  await db.collection("creatorMonetization").doc("ada").set({ status: "revoked" });
  st = await S.monetizationStatus(db, "ada", more);
  assert.equal(st.active, false);
  assert.equal(st.eligible, false, "paused accounts can't switch it back on");

  console.log("Creator monetisation server: audience counted once per person, never the author; status comes from the server record.");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

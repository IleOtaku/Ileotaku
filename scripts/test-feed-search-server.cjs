"use strict";
// Feed search against the Firestore emulator: every relevant video is found (caption, hashtag,
// sound, song artist, creator, and older posts without tokens via hashtags), hidden content never
// is, suggestions need two real people, and opening a result teaches the video its
// "Others searched for" term.
// Run: firebase emulators:exec --only firestore --project demo-ileotaku "node scripts/test-feed-search-server.cjs"
const assert = require("node:assert/strict");
require("./lib/ts-require.cjs");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-ileotaku";
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error("Run under the Firestore emulator."); process.exit(1); }
const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
if (!getApps().length) initializeApp({ projectId: "demo-ileotaku" });
const db = getFirestore();
const { postSearchTokens } = require("../lib/feedSearch.ts");
const S = require("../lib/server/feedSearchServer.ts");

const video = "https://res.cloudinary.com/demo-cloud/video/upload/feed/videos/x/a.mp4";
async function post(id, data, withTokens = true) {
  const p = { uid: "ada", handle: "ada", displayName: "Ada", content: "", hashtags: [], videoUrl: video, mediaType: "video", isDraft: false, forYouEligible: true, likes: ["u1", "u2"], viewCount: 10, createdAt: "2026-12-06T12:00:00Z", ...data };
  for (const k of Object.keys(p)) if (p[k] === undefined) delete p[k];
  if (withTokens) p.searchTokens = postSearchTokens(p);
  await db.collection("creatorFeed").doc(id).set(p);
}

(async () => {
  for (const c of ["creatorFeed", "sounds", "users", "tags", "searchQueries", "searchQueryUsers"]) {
    const snap = await db.collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  await db.collection("users").doc("ada").set({ displayName: "Ada", displayNameLower: "ada", handle: "ada", handleLower: "ada", followers: ["a", "b"], isCreator: true, email: "private@example.com" });
  await db.collection("users").doc("bayo").set({ displayName: "Bayo Naruto", displayNameLower: "bayo naruto", handle: "naruto_bayo", handleLower: "naruto_bayo", followers: [] });
  await db.collection("users").doc("banned").set({ displayName: "Spam", displayNameLower: "spam", handle: "naruto_spam", handleLower: "naruto_spam", isBanned: true });
  await db.collection("sounds").doc("song1").set({ title: "Blue Bird", titleLower: "blue bird", artist: "Ikimonogakari", artistLower: "ikimonogakari", isSong: true, spotifyTrackId: "4uLU6hMCjMI75M1A2tKUQC", usageCount: 2, isPublic: true, uploadedBy: "ada" });
  await db.collection("sounds").doc("orig1").set({ title: "original sound - @ada", titleLower: "original sound - @ada", usageCount: 1, isPublic: true, uploadedBy: "ada", uploaderHandle: "ada" });
  await db.collection("tags").doc("naruto").set({ tag: "naruto", postCount: 12 });
  await db.collection("tags").doc("narutoedit").set({ tag: "narutoedit", postCount: 3 });

  await post("caption", { content: "My Naruto AMV" });
  await post("hashtag", { content: "late night", hashtags: ["naruto"], viewCount: 9000 });
  await post("old-hashtag", { content: "from before search existed", hashtags: ["naruto"] }, false);
  await post("song-a", { content: "dance", soundId: "song1", soundTitle: "Blue Bird", soundArtist: "Ikimonogakari" });
  await post("song-b", { content: "no words about it", soundId: "song1" }, false); // found through its sound
  await post("by-creator", { uid: "bayo", handle: "naruto_bayo", displayName: "Bayo Naruto", content: "hi" });
  await post("draft", { content: "Naruto secret draft", isDraft: true });
  await post("pulled", { content: "Naruto pulled by admin", forYouEligible: false });
  await post("banned", { uid: "banned", content: "Naruto spam" });
  await post("stuffed", { content: "buy followers", searchTokens: ["naruto", "na"] }, false);
  await post("text-only", { content: "Naruto thoughts", videoUrl: undefined, mediaType: "none" });

  const ids = (list) => list.map((p) => p.id).sort();
  const found = await S.searchVideos(db, "naruto");
  assert.deepEqual(ids(found), ["by-creator", "caption", "hashtag", "old-hashtag"].sort(), "found: " + ids(found));
  assert.equal(found[0].id, "hashtag", "popular exact-hashtag video first");
  assert.ok(found.every((v) => v.likes === undefined && typeof v.likeCount === "number"), "like lists never leave the server");

  const songs = await S.searchVideos(db, "ikimonogakari");
  assert.deepEqual(ids(songs), ["song-a", "song-b"], "artist search finds every video using the song");
  assert.deepEqual(ids(await S.searchVideos(db, "blue bird")), ["song-a", "song-b"]);

  const users = await S.searchUsers(db, "naruto");
  assert.deepEqual(users.map((u) => u.uid), ["bayo"], "banned accounts never appear");
  assert.equal(users[0].email, undefined, "no private fields");
  assert.equal((await S.searchUsers(db, "@ada"))[0].followerCount, 2);
  const sounds = await S.searchSounds(db, "blue");
  assert.equal(sounds[0].id, "song1");
  assert.equal(sounds[0].spotifyTrackId, "4uLU6hMCjMI75M1A2tKUQC");
  assert.deepEqual((await S.searchSounds(db, "original")).map((s) => s.id), [], "'original sound' isn't a match on its own");
  assert.deepEqual((await S.searchTags(db, "#naru")).map((t) => t.tag), ["naruto", "narutoedit"]);

  // Suggestions appear only after two different people searched.
  await S.logSearch(db, "u1", "Naruto AMV");
  await S.logSearch(db, "u1", "naruto amv");
  let sug = await S.suggest(db, "naru");
  assert.ok(!sug.some((s) => s.kind === "query"), "one person can't plant a suggestion");
  await S.logSearch(db, "u2", "naruto amv");
  sug = await S.suggest(db, "naru");
  assert.equal(sug[0].text, "naruto amv");
  assert.equal(sug[0].kind, "query");
  assert.ok(sug.some((s) => s.kind === "hashtag" && s.text === "#naruto"));
  assert.ok(sug.some((s) => s.kind === "user" && s.text === "@naruto_bayo"));
  const q = (await db.collection("searchQueries").doc("naruto amv").get()).data();
  assert.equal(q.count, 3);
  assert.equal(q.users, 2);
  assert.deepEqual(await S.trendingSearches(db, 10), ["naruto amv"]);

  // Opening a result from a search: counted once per person, never for the author.
  await S.logSearchClick(db, "u1", "Naruto AMV", "caption");
  await S.logSearchClick(db, "u1", "Naruto AMV", "caption");
  await S.logSearchClick(db, "u2", "naruto amv", "caption");
  await S.logSearchClick(db, "ada", "naruto amv", "caption");
  assert.deepEqual((await db.collection("creatorFeed").doc("caption").get()).data().searchedFor, { "naruto amv": 2 });
  // A full list of 12 terms only lets a new term replace a one-off.
  const full = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ["term" + i, i === 0 ? 1 : 5]));
  await db.collection("creatorFeed").doc("hashtag").update({ searchedFor: full });
  await S.logSearchClick(db, "u3", "new term", "hashtag");
  const after = (await db.collection("creatorFeed").doc("hashtag").get()).data().searchedFor;
  assert.equal(Object.keys(after).length, 12);
  assert.equal(after["new term"], 1);
  assert.equal(after.term0, undefined);

  console.log("Feed search server: every relevant video found by caption, hashtag, sound, song or creator; hidden posts and banned users never; suggestions need two people; clicks feed Others searched for.");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

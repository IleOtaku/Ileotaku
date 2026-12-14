"use strict";
// AI Shorts series: creators group videos into numbered parts; viewers binge them in order,
// resume where they stopped (on any device), follow a series and hear about new parts.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");
const read = (p) => fs.readFileSync(p, "utf8");
// Values from loadTs live in another VM realm, so compare their JSON.
const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);

/* ---------------------------------------------------------------- pure helpers */
const S = loadTs("lib/shortSeries.ts");
const NEW_SERIES_PART = loadTs("types/index.ts").NotificationType.NEW_SERIES_PART;
assert.ok(NEW_SERIES_PART);
same(S.cleanSeriesTitle("  Neon   Ronin "), { ok: true, title: "Neon Ronin" });
assert.equal(S.cleanSeriesTitle("   ").ok, false);
assert.equal(S.cleanSeriesTitle(42).ok, false);
assert.equal(S.cleanSeriesTitle("x".repeat(S.SERIES_TITLE_MAX + 1)).ok, false);
assert.equal(S.cleanSeriesDescription("x".repeat(400)).length, S.SERIES_DESCRIPTION_MAX);
assert.equal(S.cleanSeriesDescription(null), "");

const ordered = S.orderParts([
  { id: "c", seriesPart: 3, createdAt: "2026-01-03" },
  { id: "a", seriesPart: 1, createdAt: "2026-01-01" },
  { id: "x", createdAt: "2026-01-05" },
  { id: "b", seriesPart: 1, createdAt: "2026-01-02" },
]);
same(ordered.map((p) => `${p.id}${p.part}`), ["a1", "b2", "c3", "x4"], "sorted by part then time, renumbered without gaps");

assert.equal(S.resumePartFor([], 5), 1, "new viewers start at Part 1");
assert.equal(S.resumePartFor([1, 2], 5), 3, "next after the furthest part");
assert.equal(S.resumePartFor([1, 4], 5), 5, "jumped ahead: continue from there, not back at 2");
assert.equal(S.resumePartFor([2, 3, 4, 5], 5), 1, "watched the end: pick up the one they missed");
assert.equal(S.resumePartFor([1, 2, 3], 3), 3, "finished: land on the last part");
assert.equal(S.resumePartFor([9], 3), 1, "progress beyond the current length is ignored");
assert.equal(S.resumePartFor([1], 0), 1);

same(S.addWatched([3, 1, "x", -2, 3], 2), [1, 2, 3]);
same(S.addWatched(undefined, 4), [4]);
assert.equal(S.addWatched(Array.from({ length: 600 }, (_, i) => i + 1), 601).length, S.MAX_WATCHED, "bounded");
assert.equal(S.unseenAfterFurthest([1, 2], 5), 3);
assert.equal(S.unseenAfterFurthest([], 4), 4);
assert.equal(S.unseenAfterFurthest([5], 5), 0);
assert.equal(S.partLabel(3, 7), "Part 3 of 7");
assert.equal(S.partLabel(3), "Part 3");
assert.equal(S.partLabel(0, 7), "");
assert.equal(S.seriesPlayerHref("abc", 4), "/feed/series/abc?part=4");
assert.equal(S.seriesPlayerHref("a b"), "/feed/series/a%20b");

/* ---------------------------------------------------------------- server module */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
function server(initial) {
  const fake = createFakeFirestore(initial);
  const mod = loadTs("lib/server/shortSeries.ts", {
    "firebase-admin/firestore": { FieldValue },
    "./firebaseAdmin": { HttpError },
    "./feedPool": { toPost: (id, d) => ({ id, ...d }) },
    // Paid parts have their own test (scripts/test-paid-episodes.cjs).
    "./paidShorts": { paidPartsFor: async () => new Map() },
  });
  return { ...mod, db: fake.db, get: fake.get };
}
const rejects = async (promise, status, re) => {
  await assert.rejects(promise, (e) => e.status === status && (!re || re.test(e.message)));
};
const video = (uid, extra = {}) => ({ uid, mediaType: "video", videoUrl: "https://v/x.mp4", videoPosterUrl: "https://v/p.jpg", createdAt: "2026-12-01T00:00:00.000Z", ...extra });

(async () => {
  const t = server({
    "users/maker": { displayName: "Maker" },
    "users/fan": { displayName: "Fan" },
    "users/other": { displayName: "Other" },
    "creatorFeed/v1": video("maker", { aiGenerated: true }),
    "creatorFeed/v2": video("maker", { createdAt: "2026-12-02T00:00:00.000Z" }),
    "creatorFeed/v3": video("maker", { createdAt: "2026-12-03T00:00:00.000Z" }),
    "creatorFeed/draft": video("maker", { isDraft: true }),
    "creatorFeed/photo": { uid: "maker", mediaType: "image" },
    "creatorFeed/theirs": video("other"),
  });
  const owner = { uid: "maker", displayName: "Maker", handle: "maker" };

  // Create
  await rejects(t.createSeries(t.db, owner, { title: "  " }), 400);
  const series = await t.createSeries(t.db, owner, { title: "Neon Ronin", description: "A cyber samurai." });
  assert.equal(series.partCount, 0);
  await rejects(t.createSeries(t.db, owner, { title: "neon ronin" }), 409, /already/);
  assert.equal((await t.listCreatorSeries(t.db, "maker")).length, 1);

  // Attach parts
  await rejects(t.attachPart(t.db, "other", series.id, "theirs"), 403, /own/);
  await rejects(t.attachPart(t.db, "maker", series.id, "theirs"), 403, /own/, "someone else's video");
  await rejects(t.attachPart(t.db, "maker", series.id, "draft"), 400, /Publish/);
  await rejects(t.attachPart(t.db, "maker", series.id, "photo"), 400, /videos/);
  await rejects(t.attachPart(t.db, "maker", "nope", "v1"), 404);

  // A follower before Part 1 goes up gets told about it.
  await t.setFollow(t.db, "fan", series.id, true);
  await t.setFollow(t.db, "fan", series.id, true);
  assert.equal(t.get(`shortSeries/${series.id}`).followerCount, 1, "following twice counts once");

  let r = await t.attachPart(t.db, "maker", series.id, "v1");
  assert.equal(r.part, 1);
  assert.equal(r.series.coverUrl, "https://v/p.jpg", "the first part's poster becomes the cover");
  assert.equal(t.get(`shortSeries/${series.id}`).aiGenerated, true, "an AI part marks the series AI");
  assert.equal(t.get("creatorFeed/v1").seriesPart, 1);
  assert.equal(t.get("creatorFeed/v1").seriesTitle, "Neon Ronin");
  r = await t.attachPart(t.db, "maker", series.id, "v1");
  assert.equal(r.part, 1, "re-adding is idempotent");
  assert.equal(t.get(`shortSeries/${series.id}`).partCount, 1);
  assert.equal((await t.attachPart(t.db, "maker", series.id, "v2")).part, 2);
  assert.equal((await t.attachPart(t.db, "maker", series.id, "v3")).part, 3);

  const other = await t.createSeries(t.db, owner, { title: "Side Story" });
  await rejects(t.attachPart(t.db, "maker", other.id, "v2"), 409, /another series/);

  const fanNotes = await t.db.collection("users").doc("fan").collection("notifications").get();
  assert.equal(fanNotes.size, 3, "one notification per new part");
  const first = fanNotes.docs.map((d) => d.data()).find((n) => /Part 1/.test(n.title));
  assert.equal(first.type, NEW_SERIES_PART);
  assert.equal(first.actionURL, `/feed/series/${series.id}?part=1`);
  const makerNotes = await t.db.collection("users").doc("maker").collection("notifications").get();
  assert.equal(makerNotes.size, 0, "the creator isn't notified about their own post");

  // Complete series take no new parts until reopened.
  await t.db.collection("creatorFeed").doc("v4").set(video("maker", { createdAt: "2026-12-04T00:00:00.000Z" }));
  await rejects(t.updateSeries(t.db, "other", series.id, { complete: true }), 403);
  await t.updateSeries(t.db, "maker", series.id, { complete: true });
  await rejects(t.attachPart(t.db, "maker", series.id, "v4"), 400, /complete/);
  await t.updateSeries(t.db, "maker", series.id, { complete: false });
  assert.equal((await t.attachPart(t.db, "maker", series.id, "v4")).part, 4);

  // Rename rewrites the label on every part.
  await t.updateSeries(t.db, "maker", series.id, { title: "Neon Ronin II" });
  assert.equal(t.get("creatorFeed/v3").seriesTitle, "Neon Ronin II");

  // Loading: owner's published videos only, in order.
  await t.db.collection("creatorFeed").doc("forged").set(video("other", { seriesId: series.id, seriesPart: 0 }));
  let detail = await t.loadSeries(t.db, series.id, "fan");
  same(detail.parts.map((p) => p.postId), ["v1", "v2", "v3", "v4"], "a forged post from someone else is ignored");
  assert.equal(detail.series.partCount, 4);
  assert.equal(detail.viewer.following, true);
  assert.equal(detail.viewer.resumePart, 1);
  assert.equal(detail.posts[0].seriesPart, 1);

  // Progress and resume.
  await rejects(t.recordProgress(t.db, "fan", series.id, 0), 400);
  await t.recordProgress(t.db, "fan", series.id, 1);
  const state = await t.recordProgress(t.db, "fan", series.id, 2);
  same(state.watched, [1, 2]);
  assert.equal(state.resumePart, 3);
  detail = await t.loadSeries(t.db, series.id, "fan");
  assert.equal(detail.viewer.resumePart, 3, "resume survives a reload / another device");
  const signedOut = await t.loadSeries(t.db, series.id);
  assert.equal(signedOut.viewer.following, false);

  let cont = await t.continueWatching(t.db, "fan");
  assert.equal(cont.length, 1);
  assert.equal(cont[0].nextPart, 3);
  assert.equal(cont[0].partCount, 4);
  await t.recordProgress(t.db, "fan", series.id, 4);
  cont = await t.continueWatching(t.db, "fan");
  assert.equal(cont.length, 0, "finished series drop off Continue watching");
  same(await t.continueWatching(t.db, "other"), []);

  // Unfollow.
  await t.setFollow(t.db, "fan", series.id, false);
  assert.equal(t.get(`shortSeries/${series.id}`).followerCount, 0);
  assert.equal(t.get(`users/fan/followedSeries/${series.id}`), undefined);

  // Banned creators' series disappear.
  await t.db.collection("users").doc("maker").set({ isBanned: true }, { merge: true });
  await rejects(t.loadSeries(t.db, series.id), 404);

  assert.throws(() => t.assertId("../x"), /Invalid/);

  /* ------------------------------------------------------------ wiring */
  const types = read("types/index.ts");
  assert.match(types, /NEW_SERIES_PART/);
  assert.match(read("components/layout/NotificationBell.tsx"), /\[NotificationType\.NEW_SERIES_PART\]: ListVideo/);
  const item = read("components/feed/TikTokFeedItem.tsx");
  assert.match(item, /<SeriesPill/, "series parts carry a pill in the feed");
  assert.match(item, /loop=\{!autoScroll && !onPlaybackEnded\}/, "the binge player gets an end event instead of a loop");
  const composer = read("components/feed/PostComposer.tsx");
  assert.match(composer, /const postId = await createPost\(input\);/);
  assert.match(composer, /if \(mediaKind === "video" && seriesChoice\.seriesId\) await attachToSeries\(postId\);/);
  assert.match(composer, /<SeriesPicker /);
  assert.match(read("components/feed/FeedClient.tsx"), /<ContinueWatching uid=\{user\?\.uid\} variant="chip" \/>/);
  assert.match(read("app/profile/[uid]/page.tsx"), /<ProfileSeriesShelf uid=\{profile\.uid\} \/>/);
  assert.match(read("app/feed/series/[id]/page.tsx"), /await params/);
  const player = read("components/feed/SeriesPlayer.tsx");
  assert.match(player, /ileotaku\.seriesAutoplay/);
  assert.match(player, /markPartWatched/);

  console.log("short series: ok");
})().catch((error) => { console.error(error); process.exit(1); });

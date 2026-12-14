"use strict";
/** The on-device For You interest model (lib/feedPreferences.ts): what each signal teaches, decay,
 * dwell classification, migration from the old model, guests, reset and "show less". */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");

const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const FF = loadTs("lib/feedFeatures.ts", {}, {});
const P = loadTs("lib/feedPreferences.ts", { "@/lib/feedFeatures": FF }, { window: {}, localStorage });
const plain = (v) => JSON.parse(JSON.stringify(v));

const clip = { id: "p1", uid: "alice", hashtags: ["Anime", "#Isekai"], soundId: "snd1", taggedSeriesId: "work9", mediaType: "video", aiGenerated: true };

// Features: what a post is about.
assert.deepEqual(plain(FF.featureKeys(clip)), ["c:alice", "t:anime", "t:isekai", "s:snd1", "w:work9", "f:video", "ai:1"]);
assert.deepEqual(plain(FF.featureKeys({ uid: "../x", type: "poll", hashtags: ["has space"] })), ["f:poll"], "bad ids and tags are dropped");

// Dwell: fast scroll-pasts are skips, most of a video is interest; finishes are counted elsewhere.
assert.equal(P.dwellSignal(800, { video: true, fraction: 0.05 }), "skip");
assert.equal(P.dwellSignal(3000, { video: true, fraction: 0.1 }), "skip");
assert.equal(P.dwellSignal(9000, { video: true, fraction: 0.6 }), "linger");
assert.equal(P.dwellSignal(20000, { video: true, fraction: 1 }), null, "a finished video was already recorded as a completion");
assert.equal(P.dwellSignal(900, { video: false }), "skip");
assert.equal(P.dwellSignal(8000, { video: false }), "linger");
assert.equal(P.dwellSignal(3000, { video: false }), null);

// Signals: taps and watching both teach; broad features move less; skips push away.
const NOW = Date.parse("2026-12-14T12:00:00Z");
const blank = { v: 3, at: NOW, features: {}, recent: [], hiddenPostIds: [], hiddenCreators: [] };
let s = P.applySignal(blank, clip, "like", NOW);
assert.equal(s.features["c:alice"], 5);
assert.equal(s.features["t:anime"], 5);
assert.equal(s.features["f:video"], 1.25, "format moves a quarter as much");
assert.deepEqual(plain(s.recent), ["p1"], "engaged posts seed co-engagement");
s = P.applySignal(s, clip, "skip", NOW);
assert.equal(s.features["c:alice"], 3);
assert.deepEqual(plain(s.recent), [], "a skip takes it back out of the seeds");
s = P.applySignal(s, clip, "notInterested", NOW);
assert.ok(s.features["c:alice"] < -10);
assert.deepEqual(plain(s.hiddenPostIds), ["p1"]);
for (let i = 0; i < 30; i++) s = P.applySignal(s, { ...clip, id: `x${i}` }, "follow", NOW);
assert.equal(s.features["c:alice"], 40, "scores are capped");

// Decay: two-week half-life, so the feed follows what they're into now.
const later = P.decayed({ "t:anime": 20, "t:old": 0.08 }, NOW, NOW + 14 * 86_400_000);
assert.ok(Math.abs(later["t:anime"] - 10) < 1e-9);
assert.equal(later["t:old"], undefined, "faded interests are dropped");

// Storage: guests learn too; old v2 data is carried over; reset keeps hidden things hidden.
P.recordFeedSignal(undefined, clip, "completion");
assert.ok(P.getFeedInterests(undefined).features["t:anime"] > 0, "signed-out viewers get a personal feed too");
store.set("ileotaku-feed-preferences-v2:u1", JSON.stringify({ tags: { Romance: 12 }, creators: { bob: -8 }, hiddenPostIds: ["h1"], hiddenCreators: ["spam"] }));
let mine = P.getFeedInterests("u1");
assert.equal(mine.features["t:romance"], 12);
assert.equal(mine.features["c:bob"], -8);
assert.equal(mine.tags.romance, 12, "older servers still get tags and creators");
assert.deepEqual(plain(mine.hiddenCreators), ["spam"]);
for (let i = 0; i < 3; i++) P.recordFeedSignal("u1", { id: `r${i}`, uid: "carol", hashtags: ["romance"] }, "like");
assert.deepEqual(plain(P.getTopInterests("u1").tags), ["romance"]);
assert.deepEqual(plain(P.getTopInterests("u1").creators), ["carol"]);
P.forgetInterest("u1", "t:romance");
assert.deepEqual(plain(P.getTopInterests("u1").tags), [], "show less of a topic");
P.resetFeedInterests("u1");
mine = P.getFeedInterests("u1");
assert.deepEqual(plain(mine.features), {});
assert.deepEqual(plain(mine.hiddenCreators), ["spam"], "refreshing For You doesn't unhide what they hid");

console.log("Feed preferences: features, dwell skips/lingers, signal weights, caps, decay, guests, v2 migration, top interests, show less, refresh.");

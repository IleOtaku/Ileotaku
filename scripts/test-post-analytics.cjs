"use strict";
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { postAnalytics } = loadTs("lib/postAnalytics.ts", {}, {});
const likers = (n) => Array.from({ length: n }, (_, i) => `u${i}`);

const v = postAnalytics({ mediaType: "video", uniqueViewers: 200, viewCount: 260, likes: likers(40), commentCount: 10, shareCount: 6, repostCount: 4, bookmarkCount: 20, watchTime: 1500, completedViews: 90, profileVisitsFromPost: 12, tipCount: 3 });
assert.equal(v.viewers, 200, "unique viewers, not raw views");
assert.equal(v.engagementRate, 80 / 200);
assert.equal(v.avgWatchSeconds, 7.5);
assert.equal(v.completionRate, 0.45);
assert.equal(v.profileVisits, 12);

const photo = postAnalytics({ mediaType: "images", viewCount: 0, likes: likers(3) });
assert.equal(photo.viewers, 3, "never fewer viewers than likers");
assert.equal(photo.avgWatchSeconds, null, "watch-through is for videos");
assert.equal(photo.completionRate, null);

const empty = postAnalytics({ mediaType: "video", likes: [] });
assert.equal(empty.engagementRate, 0);
assert.equal(empty.completionRate, 0, "no division by zero");
assert.equal(postAnalytics({ mediaType: "video", uniqueViewers: 2, completedViews: 9, likes: [] }).completionRate, 1, "capped at 100%");
console.log("Post analytics: unique viewers, engagement rate, average watch, completion (capped), no divide-by-zero.");

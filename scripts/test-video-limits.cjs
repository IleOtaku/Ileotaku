"use strict";
// Video length/size limits for feed posts, DMs and stories (lib/videoLimits.ts): one table,
// tiered by membership, checked against the file's real duration before anything uploads.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const read = (p) => fs.readFileSync(p, "utf8");
const MB = 1024 * 1024;

const L = loadTs("lib/videoLimits.ts");
const { MEMBERSHIP_LIMITS } = loadTs("lib/oba.ts");

// The table.
assert.equal(L.VIDEO_LIMITS.feed.free.maxSeconds, 180);
assert.equal(L.VIDEO_LIMITS.feed.platinum.maxSeconds, 300);
assert.equal(L.VIDEO_LIMITS.feed.oba.maxSeconds, 600);
assert.equal(L.VIDEO_LIMITS.dm.free.maxSeconds, 60);
assert.equal(L.VIDEO_LIMITS.dm.platinum.maxSeconds, 180);
assert.equal(L.VIDEO_LIMITS.dm.oba.maxSeconds, 300);
for (const tier of ["free", "platinum", "oba"]) {
  assert.equal(L.VIDEO_LIMITS.story[tier].maxSeconds, MEMBERSHIP_LIMITS[tier].storySeconds, "stories match the advertised perk");
  assert.ok(L.VIDEO_LIMITS.feed[tier].maxBytes <= 100 * MB, "feed files stay within 100 MB");
  assert.ok(L.VIDEO_LIMITS.dm[tier].maxBytes <= 50 * MB);
  assert.ok(L.VIDEO_LIMITS.story[tier].maxBytes <= 50 * MB);
  for (const surface of ["feed", "dm", "story"]) {
    const t = L.VIDEO_LIMITS[surface];
    assert.ok(t.free.maxSeconds <= t.platinum.maxSeconds && t.platinum.maxSeconds <= t.oba.maxSeconds, `${surface}: higher tiers never get less`);
  }
}

// Tiers.
const future = new Date(Date.now() + 86_400_000).toISOString();
const past = new Date(Date.now() - 86_400_000).toISOString();
assert.equal(L.videoTier(null), "free");
assert.equal(L.videoTier({}), "free");
assert.equal(L.videoTier({ isPlatinum: true }), "platinum");
assert.equal(L.videoTier({ platinumPassUntil: future }), "platinum", "roulette pass counts as Platinum");
assert.equal(L.videoTier({ platinumPassUntil: past }), "free");
assert.equal(L.videoTier({ obaUntil: future }), "oba");
assert.equal(L.videoTier({ obaUntil: past, isPlatinum: true }), "platinum", "lapsed Oba falls back");

// Checks.
const small = { size: 5 * MB };
assert.equal(L.videoLimitError("feed", "free", small, 179), null);
assert.equal(L.videoLimitError("feed", "free", small, 180.6), null, "a second of rounding slack");
assert.match(L.videoLimitError("feed", "free", small, 240), /up to 3 min long; this one is 4 min\. Trim it first\. Platinum allows 5 min, Oba 10 min\./);
assert.equal(L.videoLimitError("feed", "platinum", small, 240), null);
assert.match(L.videoLimitError("feed", "platinum", small, 400), /Oba allows 10 min/);
assert.doesNotMatch(L.videoLimitError("feed", "oba", small, 700), /allows/, "no upsell past the top tier");
assert.match(L.videoLimitError("dm", "free", small, 75), /Videos in messages can be up to 1 min/);
assert.match(L.videoLimitError("story", "free", small, 45), /Story videos can be up to 30 sec/);
assert.equal(L.videoLimitError("story", "oba", small, 170), null);
assert.match(L.videoLimitError("dm", "oba", { size: 60 * MB }, 10), /under 50 MB/);
assert.match(L.videoLimitError("feed", "oba", { size: 101 * MB }, 10), /under 100 MB/);
assert.equal(L.videoLimitError("dm", "free", small, 0), null, "unreadable length: only the size cap applies");
assert.equal(L.videoLimitError("dm", "free", small, NaN), null);
assert.equal(L.formatLimitSeconds(90), "1.5 min");
assert.equal(L.limitHint(L.VIDEO_LIMITS.feed.free), "Up to 3 min · 100 MB");

// Wiring: every user video upload path checks before uploading.
const feed = read("lib/creatorFeed.ts");
const upload = feed.slice(feed.indexOf("export async function uploadPostVideo"));
assert.ok(upload.indexOf('assertVideoWithinLimit("feed"') < upload.indexOf("uploadVideo("), "feed: measured before upload");
assert.match(read("components/feed/VideoUploader.tsx"), /uploadPostVideo\(\s*user\.uid,\s*normalized,\s*progressCallback,\s*tier,\s*\)/);
const dms = read("components/messages/MessagesClient.tsx");
assert.match(dms, /await assertVideoWithinLimit\("dm", tier, file\)/);
assert.match(dms, /function handleCameraCapture[\s\S]{0,200}stageWithinVideoLimits\(\[file\]\)/, "camera recordings are checked too");
assert.match(read("app/api/dms/private-media/upload/route.ts"), /VIDEO_LIMITS\.dm\.oba\.maxBytes/);
assert.match(read("components/stories/StoryCreateModal.tsx"), /assertVideoWithinLimit\("story", videoTier\(profile\), picked\)/);
const stories = read("lib/stories.ts");
assert.ok(stories.indexOf('assertVideoWithinLimit("story"') < stories.indexOf("uploadVideo(media.file"), "createStory re-checks before upload");

console.log("video limits: ok");

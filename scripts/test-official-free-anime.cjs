"use strict";
// Offline checks for the official free anime catalogue: no network, no Firestore.
const assert = require("node:assert/strict");
const fs = require("node:fs");

const script = fs.readFileSync("scripts/import-official-free-anime.js", "utf8");
const { SERIES, CHANNELS, NOT_EPISODE, EP_NUMBER, episodeName } = require("./import-official-free-anime.js");

// Write safety and rights posture.
assert.match(script, /if \(APPLY && !CONFIRM\)/);
assert.match(script, /Refusing wrong Firebase project/);
assert.match(script, /source: "official_external"/);
assert.match(script, /rightsBasis: "official-link"/);
assert.match(script, /monetizationEnabled: false/);
assert.match(script, /coins: 0/);
assert.match(script, /videoUrl: ""/);
assert.match(script, /reviewedBy: "official-youtube-curator"/);
// Only its own curated docs are ever replaced or removed.
assert.match(script, /existing\.data\(\)\.reviewedBy !== "official-youtube-curator"/);
const lib = fs.readFileSync("scripts/lib/youtube-official.cjs", "utf8");
assert.doesNotMatch(lib + script, /googlevideo|videoplayback|ytdl|yt-dlp|youtube-dl/i, "never fetches video streams");

// Every listed title is verified against a fixed official channel id.
assert.match(script, /v\.channelId !== ch\.id/);
assert.match(script, /embeddable\(ep\.videoId\)/);
const ids = new Set();
for (const s of SERIES) {
  assert.match(s.id, /^yt-[a-z0-9-]+$/);
  assert.ok(!ids.has(s.id), "duplicate " + s.id);
  ids.add(s.id);
  const ch = CHANNELS[s.channel];
  assert.ok(ch, s.id + " has a known channel");
  assert.match(ch.id, /^UC[\w-]{22}$/);
  assert.ok(s.playlists.length > 0 && s.playlists.every((p) => /^PL[\w-]{16,40}$/.test(p)), s.id + " playlists");
  assert.ok(["anime", "donghua", "african"].includes(s.kind), s.id + " kind");
  assert.ok(s.synopsis.length > 40, s.id + " synopsis");
  assert.ok(["all", "13+", "16+", "18+"].includes(s.contentRating));
}
for (const kind of ["anime", "donghua", "african"]) assert.ok(SERIES.some((s) => s.kind === kind), "has " + kind);
// The retired imports are gone from the catalogue.
assert.doesNotMatch(script, /GOD MARS|Tsukumogami|Gutsy Frog|morevna/i);

// A numbered series is only listed when its first episode is playable.
assert.match(script, /numberRe && episodes\.length && episodes\[0\]\.n !== 1/);

// Filtering: trailers, members-only, compilations never become episodes.
for (const t of [
  "UNDEAD UNLUCK | English DUB | Official Main Trailer",
  "【Members Only】ENG SUB | Perfect World EP01-EP10 | Full Version",
  "MULTI SUB《盘龙》Coiling Dragon | EP1-EP20合集 Full Version",
  "🦊 EP01-48 FULL COLLECTION | MULTISUB | Fox Spirit Matchmaker",
  "PV 倒数2天 |《盘龙》Coiling Dragon",
]) assert.match(t, NOT_EPISODE, t);
for (const t of [
  "SONIC X - EP01 Chaos Control Freaks | English Dub | Full Episode",
  "【会员抢先看】ENG SUB《盘龙》Coiling Dragon Ep1 | 腾讯视频-动漫",
  "ENG SUB | Renegade Immortal EP02 | Tian Ni Pearl | Tencent Video-ANIMATION",
]) assert.doesNotMatch(t, NOT_EPISODE, t);
assert.equal("ENG SUB | Renegade Immortal EP02 | Tian Ni Pearl".match(EP_NUMBER)[1], "2");

// Episode names: readable English where the upload has one, nothing otherwise.
const byId = Object.fromEntries(SERIES.map((s) => [s.id, s]));
assert.equal(episodeName("SONIC X - EP01 Chaos Control Freaks | English Dub | Full Episode", byId["yt-sonic-x"]), "Chaos Control Freaks");
assert.equal(episodeName("ENG SUB | Renegade Immortal EP02 | Tian Ni Pearl | Tencent Video-ANIMATION", byId["yt-renegade-immortal"]), "Tian Ni Pearl");
assert.equal(episodeName("🥊MULTISUB | EP01 | Martial Peak | YUEWEN ANIMATION【Yuewen Anime Membership】", byId["yt-martial-peak"]), "");
assert.equal(episodeName("Bush Baby Is Scared of the Hospital | Akili and Me", byId["yt-akili-and-me"]), "Bush Baby Is Scared of the Hospital");

// The app plays them through YouTube's own embedded player, inside Screen.
const player = fs.readFileSync("components/animation/YouTubeEpisodePlayer.tsx", "utf8");
assert.match(player, /https:\/\/www\.youtube\.com\/iframe_api/);
assert.match(player, /youtube-nocookie\.com/);
assert.match(player, /Watch on YouTube/);
assert.match(player, /data-ileotaku-video-player/);
const watch = fs.readFileSync("components/animation/AnimationWatchClient.tsx", "utf8");
assert.match(watch, /<YouTubeEpisodePlayer/);
const types = fs.readFileSync("lib/animationCatalog.ts", "utf8");
assert.match(types, /"official_external"/);
assert.match(types, /youtubeId\?: string/);
assert.doesNotMatch(types.match(/export const VALID_RIGHTS[^;]+;/)?.[0] || "", /official-link/);
const client = fs.readFileSync("components/animation/AnimationDetailClient.tsx", "utf8");
assert.match(client, /series\.source === "official_external"/);

// The removal tool only touches importer-written docs.
const removal = fs.readFileSync("scripts/remove-imported-animation.cjs", "utf8");
assert.match(removal, /IMPORTER_REVIEWERS/);
assert.match(removal, /if \(APPLY && !CONFIRM\)/);

console.log(`Official free catalogue: ${SERIES.length} titles from ${Object.keys(CHANNELS).length} verified rightsholder channels, played via YouTube's embedded player, never rehosted or monetised.`);

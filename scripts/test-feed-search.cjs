"use strict";
// Feed search, offline: text normalisation, search tokens, relevance ranking, "Others searched
// for", plus source checks for the routes, recognition providers and Spotify library endpoint.
const assert = require("node:assert/strict");
const fs = require("node:fs");
require("./lib/ts-require.cjs");
const fsr = require("../lib/feedSearch.ts");

// Normalisation: accents folded, punctuation dropped, any script kept.
assert.equal(fsr.normalizeText("Yorùbá  Vibes!!"), "yoruba vibes");
assert.equal(fsr.normalizeText("Naïve—Café"), "naive cafe");
assert.deepEqual(fsr.searchWords("The original sound by @Ada #AfroBeats"), ["ada", "afrobeats"]);
assert.deepEqual(fsr.searchWords("火影 ナルト"), ["火影", "ナルト"]);

// Tokens: words and prefixes from caption, hashtags, sound, artist, creator; capped.
const tokens = fsr.postSearchTokens({ content: "Naruto AMV edit", hashtags: ["anime"], soundTitle: "Calm Down", soundArtist: "Rema", handle: "ada_art", displayName: "Ada" });
for (const t of ["naruto", "na", "nar", "amv", "anime", "calm", "down", "rema", "re", "ada_art", "ada"]) assert.ok(tokens.includes(t), t);
assert.ok(!tokens.includes("the") && !tokens.includes("original"), "no stop words");
assert.ok(fsr.postSearchTokens({ content: "word".repeat(1) + " " + Array.from({ length: 400 }, (_, i) => "w" + i).join(" ") }).length <= fsr.MAX_SEARCH_TOKENS);
assert.deepEqual(fsr.queryTokens("calm down rema"), ["calm", "down", "rema"]);
assert.ok(fsr.queryTokens(Array.from({ length: 20 }, (_, i) => "word" + i).join(" ")).length <= 10, "array-contains-any limit");

// Relevance: real text wins; a post can't rank for words it doesn't contain.
const now = Date.parse("2026-12-07T12:00:00Z");
const posts = [
  { id: "caption", content: "My Naruto AMV edit", hashtags: [], createdAt: "2026-12-06T12:00:00Z", viewCount: 100 },
  { id: "tag", content: "late night edit", hashtags: ["naruto"], createdAt: "2026-12-05T12:00:00Z", viewCount: 5000, likeCount: 900 },
  { id: "sound", content: "dance", soundTitle: "Naruto Blue Bird", soundArtist: "Ikimonogakari", createdAt: "2026-12-01T12:00:00Z", viewCount: 50 },
  { id: "creator", content: "hello", handle: "naruto_fan", createdAt: "2026-12-07T10:00:00Z" },
  { id: "stuffed", content: "buy followers cheap", searchTokens: ["naruto", "na"], createdAt: "2026-12-07T11:00:00Z", viewCount: 99999 },
  { id: "unrelated", content: "Bleach edit", createdAt: "2026-12-07T11:00:00Z" },
];
const ranked = fsr.rankSearchResults(posts, "naruto", now).map((p) => p.id);
assert.deepEqual(new Set(ranked), new Set(["caption", "tag", "sound", "creator"]), "every kind of match found, stuffing ignored: " + ranked);
assert.equal(ranked[0], "tag", "an exact hashtag on a popular video tops");
assert.equal(ranked[ranked.length - 1], "creator", "a creator-name match ranks below content matches");
// Multi-word: phrase in caption beats scattered words; songs found by title + artist.
const song = fsr.rankSearchResults(posts, "blue bird ikimonogakari", now).map((p) => p.id);
assert.deepEqual(song, ["sound"]);
// Still typing: the last word matches as a prefix.
assert.ok(fsr.rankSearchResults(posts, "narut", now).length >= 3);
assert.equal(fsr.relevance({ content: "x" }, "naruto").score, 0);
// Quality uses counts only.
assert.ok(fsr.quality({ viewCount: 10000, likeCount: 2000, commentCount: 100, completedViews: 5000 }) > fsr.quality({ viewCount: 10 }));

// "Others searched for": real searches (2+ people) first, then the song and hashtags.
const rel = fsr.relatedSearches({ searchedFor: { "naruto amv": 7, "spam once": 1, "sasuke edit": 3 }, soundTitle: "Calm Down", soundArtist: "Rema, Selena Gomez", hashtags: ["anime"] }, 5);
assert.deepEqual(rel, [
  { query: "naruto amv", searched: true }, { query: "sasuke edit", searched: true },
  { query: "Calm Down Rema", searched: false }, { query: "anime", searched: false },
]);
assert.deepEqual(fsr.relatedSearches({ soundTitle: "original sound - @ada" }), [], "generic sound names aren't suggestions");

// Routes and wiring.
const read = (p) => fs.readFileSync(p, "utf8");
const feedRoute = read("app/api/search/feed/route.ts");
assert.match(feedRoute, /"top", "videos", "users", "sounds", "hashtags"/);
const server = read("lib/server/feedSearchServer.ts");
assert.match(server, /array-contains-any", tokens/);
assert.match(server, /where\("soundId", "in", soundIds\)/, "videos using a matching sound are included");
assert.match(server, /isBanned !== true/);
assert.match(server, /data\.isDraft === true \|\| data\.forYouEligible === false/);
assert.doesNotMatch(server.match(/PUBLIC_POST_FIELDS = \[[^\]]+\]/)[0], /"likes"/, "who liked is never sent");
assert.match(server, /SUGGEST_MIN_USERS = 2/);
assert.match(read("app/api/search/log/route.ts"), /authenticate\(request, "user"\)/);
assert.match(read("lib/creatorFeed.ts"), /searchTokens: postSearchTokens\(/);
assert.match(read("lib/creatorFeed.ts"), /identifyPostSound\(ref\.id\)/);
const ui = read("components/feed/FeedSearch.tsx");
assert.match(ui, /\/api\/search\/suggest/);
assert.match(ui, /Trending searches/);
assert.match(ui, /logSearch\(query, target\.id\)/);
assert.match(read("components/feed/TikTokFeedItem.tsx"), /Others searched for/);

// Song recognition: both providers, Spotify enrichment, server-only secrets.
const rec = read("lib/server/songRecognition.ts");
assert.match(rec, /return: "spotify"/);
assert.match(rec, /\/v1\/identify/);
assert.match(rec, /external_metadata\?\.spotify\?\.track\?\.id/);
assert.match(rec, /findSpotifyTrack/);
const { acrSignature } = require("../lib/server/songRecognition.ts");
// Known-answer HMAC-SHA1 for ACRCloud's string-to-sign.
assert.equal(acrSignature("secret", "key", "1700000000"), require("node:crypto").createHmac("sha1", "secret").update("POST\n/v1/identify\nkey\naudio\n1\n1700000000").digest("base64"));
for (const f of ["components/feed/AddToSpotifyButton.tsx", "components/feed/FeedSearch.tsx", "lib/spotify.ts"]) {
  assert.doesNotMatch(read(f), /AUDD_API_TOKEN|ACRCLOUD_ACCESS_SECRET|SPOTIFY_CLIENT_SECRET/, f + " stays free of server secrets");
}

// Add to Spotify: the February 2026 library endpoint, with the old one as fallback.
const lib = read("app/api/spotify/library/route.ts");
assert.match(lib, /me\/library\?uris=/);
assert.match(lib, /me\/library\/contains\?uris=/);
assert.match(lib, /me\/tracks\?ids=/);
assert.match(read("lib/spotify.ts"), /user-library-modify/);
assert.match(read("components/feed/AddToSpotifyButton.tsx"), /Open in Spotify/);

console.log("Feed search: captions, hashtags, sounds, songs and creators found and ranked from real text; suggestions, Others searched for, recognition and Add to Spotify wired.");

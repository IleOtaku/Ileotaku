"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = (path) => fs.readFileSync(path, "utf8");

const spotify = read("lib/spotify.ts");
const sync = read("lib/nowPlaying.ts");
const auth = read("components/layout/AuthProvider.tsx");
const card = read("components/spotify/NowPlayingCard.tsx");
const publicRefresh = read("app/api/spotify/live/route.ts");
const settings = read("components/profile/SettingsTab.tsx");
const jam = read("lib/spotifyJam.ts");
const types = read("types/index.ts");

assert.match(spotify, /Spotify playback request failed/);
assert.match(spotify, /Spotify connection expired or unavailable/);
// Spotify no longer sends preview_url for most tracks (and episodes have no artists/album):
// a missing field must never reach Firestore as undefined (diagnostics: nowPlaying setDoc failures).
assert.match(spotify, /previewUrl: item\.preview_url \?\? null/);
assert.match(spotify, /item\.artists\?\.map/);
assert.match(spotify, /last\.track\.artists\?\.map/);
// Diagnostics: a 403 (account not allowed to use the app) repeats forever; back off, don't log it.
assert.match(spotify, /\[0, 401, 403, 429\]\.includes\(error\.status\)/);
assert.match(sync, /error\.status === 403\) return 30 \* 60_000/);
assert.doesNotMatch(sync, /\{ \.\.\.payload, updatedAt/, "nowPlaying writes must drop undefined fields first.");
assert.equal((sync.match(/\.\.\.defined\(payload\)/g) || []).length, 2);
assert.match(sync, /if \(current\)/, "Pauses must retain current track details.");
assert.match(sync, /isPlaying: current\.isPlaying/);
assert.match(sync, /progressMs: current\.progressMs/);
assert.match(sync, /syncedAtMs/);
assert.match(sync, /document\.addEventListener\("visibilitychange"/);
assert.match(sync, /12_000/);
assert.match(auth, /startNowPlayingSync\(user\.uid\)/);
assert.doesNotMatch(card, /startNowPlayingSync\(/, "Card must not create duplicate owner pollers.");
assert.match(card, /data-testid="spotify-progress"/);
assert.match(card, /data-testid="spotify-playback-status"/);
assert.match(card, /aria-valuenow=/);
assert.match(card, /t\("pausedShort"\)/, "Paused playback status must use the selected language");
assert.match(card, /data\.syncedAtMs/);
assert.match(card, /t\("jam"\)/, "Jam invite action must use the selected language");
assert.match(card, /api\/spotify\/live/);
assert.match(card, /viewer!\.getIdToken\(\)/);
assert.match(publicRefresh, /await authenticate\(request\)/);
assert.match(publicRefresh, /spotifyConnected !== true/);
assert.match(publicRefresh, /showNowPlaying === false/);
assert.match(publicRefresh, /spotifyPlaybackPolls/);
assert.match(publicRefresh, /db\.runTransaction/);
assert.match(publicRefresh, /12_000/);
assert.match(publicRefresh, /FieldValue\.serverTimestamp/);
assert.doesNotMatch(publicRefresh, /return Response\.json\(\{[^}]*accessToken/);
assert.match(settings, /spotify-jam-invite/);
assert.match(settings, /normalizeSpotifyJamInvite\(input\)/);
assert.match(settings, /spotifyJamInviteUrl: ""/);
assert.match(jam, /spotify\.link/);
assert.match(types, /spotifyJamInviteUrl\?: string/);
assert.match(types, /syncedAtMs\?: number/);
console.log("Spotify live status, paused seek, privacy, rate limits, and Jam invite contracts passed.");

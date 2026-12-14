"use strict";
// Fixes for what the admin Error Logs showed in production (scripts/diagnostics-report.cjs):
// a Spotify poller that hit HTTP 429 1,000+ times in a week, network blips logged as bugs,
// push sign-up before the service worker was active, and series edits that sent `undefined`.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");

const logged = [];
const firestore = { doc: (...p) => p.join("/"), getDoc: async () => ({ exists: () => false }), setDoc: async () => {}, updateDoc: async () => {}, deleteDoc: async () => {}, addDoc: async (_c, v) => { logged.push(v); }, collection: (...p) => p.join("/") };
const currentUser = { uid: "owner" };
const firebase = { auth: { currentUser }, db: {} };

/* ---------------------------------------------------------------- error logger */
const logger = loadTs("lib/errorLogger.ts", { "firebase/firestore": firestore, "./firebase": firebase });
(async () => {
  await logger.logError(new TypeError("Failed to fetch"), { operation: "x" });
  await logger.logError(new TypeError("Load failed"), { operation: "x" });
  assert.equal(logged.length, 0, "browser network blips are not bugs");
  for (let i = 0; i < 5; i++) await logger.logError(new Error("Same thing"), { operation: "loop" });
  assert.equal(logged.length, 1, "a loop reports the same error once per 10 minutes, not every tick");
  await logger.logError(new Error("Same thing"), { operation: "elsewhere" });
  assert.equal(logged.length, 2, "the same message from another place still reports");
  assert.equal(logger.shouldLog("Later", "loop", Date.now() + 11 * 60_000), true);

  /* ---------------------------------------------------------------- spotify client */
  const responses = [];
  let refreshed = 0;
  const spotifyMocks = {
    "firebase/firestore": { ...firestore, getDoc: async () => ({ exists: () => true, data: () => ({ accessToken: "old", refreshToken: "r", expiresAt: Date.now() + 3_600_000 }) }) },
    "./firebase": firebase,
    "./errorLogger": { logError: async (e) => { logged.push({ message: e.message }); } },
  };
  const fetch = async (url) => {
    if (url === "/api/spotify/refresh") { refreshed++; return { ok: true, json: async () => ({ access_token: "new", expires_in: 3600 }) }; }
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return { ok: next.status >= 200 && next.status < 300, status: next.status, headers: { get: (h) => (h === "Retry-After" ? next.retryAfter ?? null : null) }, json: async () => next.body };
  };
  const spotify = loadTs("lib/spotify.ts", spotifyMocks, { fetch });
  const before = logged.length;

  responses.push({ status: 429, retryAfter: "120" });
  await assert.rejects(spotify.getRecentlyPlayed("owner"), (e) => e.status === 429 && e.retryAfterMs === 120_000);
  assert.equal(logged.length, before, "a rate limit is waited out, not logged");

  responses.push({ status: 401 }, { status: 204 });
  assert.equal(await spotify.getCurrentlyPlaying("owner"), null);
  assert.equal(refreshed, 1, "a 401 refreshes the token once and retries");

  responses.push(new TypeError("Failed to fetch"));
  await assert.rejects(spotify.getCurrentlyPlaying("owner"), (e) => e.status === 0);
  assert.equal(logged.length, before, "offline is not a bug");

  responses.push({ status: 400 });
  await assert.rejects(spotify.getCurrentlyPlaying("owner"));
  assert.equal(logged.length, before + 1, "an unexpected Spotify answer is still reported");

  currentUser.uid = "someone-else";
  assert.equal(await spotify.getSpotifyAuth("owner"), null, "signed out mid-poll: no read, no 'insufficient permissions' log");
  currentUser.uid = "owner";

  /* ---------------------------------------------------------------- now playing poller */
  const SpotifyRequestError = spotify.SpotifyRequestError;
  const np = loadTs("lib/nowPlaying.ts", {
    "firebase/firestore": firestore, "./firebase": firebase, "./errorLogger": { logError: async () => {} },
    "./spotify": spotify,
  });
  assert.equal(np.nextSyncDelay(new SpotifyRequestError("x", 429, 300_000)), 300_000, "honours Retry-After");
  assert.equal(np.nextSyncDelay(new SpotifyRequestError("x", 429, 5_000)), 60_000, "never sooner than a minute after a 429");
  assert.equal(np.nextSyncDelay(new Error("Spotify connection expired or unavailable.")), 300_000);

  const sync = fs.readFileSync("lib/nowPlaying.ts", "utf8");
  assert.match(sync, /RECENT_TTL_MS = 5 \* 60_000/, "recently-played is asked at most every 5 minutes");
  assert.match(sync, /Date\.now\(\) >= waitUntil/, "refocusing the tab can't skip a back-off");
  assert.match(sync, /10 \* 60_000, delay \* 2 \*\*/, "repeated failures back off up to 10 minutes");

  /* ---------------------------------------------------------------- push + series edits */
  const fcm = fs.readFileSync("lib/fcm.ts", "utf8");
  assert.match(fcm, /activeRegistration\(await navigator\.serviceWorker\.register/, "push waits for an active service worker");
  const series = fs.readFileSync("lib/publishedSeries.ts", "utf8");
  assert.match(series, /filter\(\(\[, value\]\) => value !== undefined\)/, "series edits drop undefined fields");
  assert.match(fs.readFileSync("lib/referrals.ts", "utf8"), /response\.status >= 500/, "refused referral codes aren't logged as bugs");

  console.log("diagnostics fixes tests passed");
})().catch((error) => { console.error(error); process.exit(1); });

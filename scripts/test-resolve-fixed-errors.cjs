"use strict";
const assert = require("node:assert/strict");
const { createFakeFirestore } = require("./fake-firestore.cjs");
const lib = require("./resolve-fixed-errors.cjs");

(async () => {
  const msg = "Function setDoc() called with invalid data. Unsupported field value: undefined (found in field previewUrl in document users/abc/nowPlaying/default)";
  assert.equal(lib.fixFor(msg)?.id, "nowplaying-undefined-field");
  assert.equal(lib.fixFor("Unsupported field value: undefined (found in field x in document posts/p1)"), null);
  assert.equal(lib.fixFor(undefined), null);
  const op = (message, operation) => lib.fixFor(message, operation)?.id ?? null;
  assert.equal(op("Spotify recent-track request failed: 429", "spotify.getRecentlyPlayed"), "spotify-expected-failures");
  assert.equal(op("Spotify playback request failed: 403", "nowPlaying.updateNowPlaying"), "spotify-expected-failures");
  assert.equal(op("Spotify playback request failed: 400", "nowPlaying.updateNowPlaying"), null, "Other statuses stay open.");
  assert.equal(op("Spotify playback request failed: 429", "spotify.searchTracks"), null);
  assert.equal(op("Failed to fetch", "tipCreator"), "browser-offline");
  assert.equal(op("Load failed"), "browser-offline");
  assert.equal(op("Missing or insufficient permissions.", "spotify.getSpotifyAuth"), "spotify-auth-signed-out");
  assert.equal(op("Missing or insufficient permissions.", "admin.updateUser"), null, "Unfixed permission errors stay open.");
  assert.equal(op("Failed to execute 'subscribe' on 'PushManager': Subscription failed - no active Service Worker", "fcm.requestNotificationPermission"), "push-no-active-worker");
  assert.equal(op("Function updateDoc() called with invalid data. Unsupported field value: undefined (found in field updateSchedule in document creatorWorks/x)", "updateSeriesDetails"), "series-details-undefined");
  assert.equal(op("Function setDoc() called with invalid data. Unsupported field value: undefined (found in document groupReports/x)", "submitGroupReport"), "group-report-undefined");
  assert.equal(op("Referral rewards are only available during the first 7 days after signup.", "referrals.applyReferral"), "referral-window");
  assert.equal(op("Missing or insufficient permissions.", "analytics.bumpDailyReads"), "daily-reads-signed-out");
  assert.equal(op("Connection failed.", "sendDM"), null);
  assert.equal(op("Chapter index unavailable", "getSeriesChapters"), null);

  const fake = createFakeFirestore();
  fake.put("errors/a", { status: "open", message: msg });
  fake.put("errors/b", { status: "open", message: msg.replace("previewUrl", "albumArt") });
  fake.put("errors/c", { status: "open", message: "Something else broke" });
  fake.put("errors/e", { status: "open", message: "Spotify recent-track request failed: 429", context: { operation: "spotify.getRecentlyPlayed" } });
  fake.put("errors/d", { status: "resolved", message: msg });

  const dry = await lib.resolveFixed(fake.db, { apply: false });
  assert.equal(dry.total, 3);
  assert.equal(fake.get("errors/a").status, "open", "A dry run writes nothing.");

  const applied = await lib.resolveFixed(fake.db, { apply: true, now: "2026-12-17T00:00:00.000Z" });
  assert.equal(applied.total, 3);
  assert.equal(fake.get("errors/e").status, "resolved");
  assert.equal(fake.get("errors/a").status, "resolved");
  assert.equal(fake.get("errors/b").status, "resolved");
  assert.equal(fake.get("errors/c").status, "open", "Unrelated errors stay open.");
  assert.match(fake.get("errors/a").resolvedNote, /PR #122/);

  assert.equal(lib.parseArgs(["--apply"]).confirmed, false);
  await assert.rejects(lib.run(["--project-id", "other"]), /ileotaku-17a2d/);
  await assert.rejects(lib.run(["--project-id", "ileotaku-17a2d", "--apply"]), /confirm-resolve-fixed/);
  console.log("Resolve-fixed-errors tests passed.");
})().catch((error) => { console.error(error); process.exit(1); });

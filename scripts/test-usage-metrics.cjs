"use strict";
// Admin Usage tab: app vs website presence, counted once per person per day per platform.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore } = require("./fake-firestore.cjs");

const U = loadTs("lib/server/usageMetrics.ts", {}, {});
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-21T09:00:00Z");
const plain = (v) => JSON.parse(JSON.stringify(v));

// Days are Nigerian days: 23:30 UTC on the 20th is already the 21st in Lagos.
assert.equal(U.dayKey(Date.parse("2026-12-20T23:30:00Z")), "2026-12-21");
assert.equal(U.dayKey(Date.parse("2026-12-20T22:30:00Z")), "2026-12-20");
assert.equal(new Date(U.startOfDay(NOW)).toISOString(), "2026-12-20T23:00:00.000Z");
assert.deepEqual(plain(U.recentDays(NOW, 3)), ["2026-12-19", "2026-12-20", "2026-12-21"]);

// The installed Android app (OkHttp) is recognised even before it sends a client header.
assert.equal(U.detectClient("okhttp/4.12.0", null), "app");
assert.equal(U.detectClient("lOtaku/0.14.1", null), "app", "React Native's default agent for the installed app");
assert.equal(U.detectClient("com.ileotaku.mobile/0.14.1", null), "app");
assert.equal(U.detectClient("Mozilla/5.0 (Linux; Android 14; IleOtaku/1.0) Chrome/131", null), "web", "a browser mentioning the name is still a browser");
assert.equal(U.appVersionFromAgent("lOtaku/0.14.1"), "0.14.1");
assert.equal(U.appVersionFromAgent("okhttp/4.12.0"), null);
assert.equal(U.appVersionFromAgent("Mozilla/5.0"), null);
assert.equal(U.detectClient("Mozilla/5.0 (Linux; Android 14) Chrome/131", null), "web");
assert.equal(U.detectClient("Mozilla/5.0", "app"), "app");
assert.equal(U.detectClient("okhttp/4.12.0", "web"), "web");
assert.equal(U.detectClient(null, "desktop"), "web");

// Accounts by uid; signed-out browsers by a hashed random id; junk is ignored.
assert.equal(U.visitorKey("abc123", "x".repeat(20)), "u_abc123");
assert.match(U.visitorKey(null, "a".repeat(32)), /^v_[0-9a-f]{32}$/);
assert.notEqual(U.visitorKey(null, "a".repeat(32)), "v_" + "a".repeat(32), "the raw id is never stored");
assert.equal(U.visitorKey(null, "short"), null);
assert.equal(U.visitorKey("bad/uid", "../../x"), null);
assert.equal(U.cleanVersion("0.14.2"), "0.14.2");
assert.equal(U.cleanVersion("<script>"), null);

(async () => {
  const { db } = createFakeFirestore({
    "users/a": {}, "users/b": {}, "users/c": {},
    "nativePushDevices/d1": { uid: "a", enabled: true, updatedAt: new Date(NOW - 2 * DAY).toISOString() },
    "nativePushDevices/d2": { uid: "a", enabled: true, updatedAt: new Date(NOW - 40 * DAY).toISOString() },
    "nativePushDevices/d3": { uid: "b", enabled: false, updatedAt: new Date(NOW).toISOString() },
  });
  // a: app today and website 3 days ago; b: website today; c: app 10 days ago on an old version.
  assert.equal(await U.recordPresence(db, { key: "u_a", uid: "a", client: "app", appVersion: "0.14.2", now: NOW }), true);
  assert.equal(await U.recordPresence(db, { key: "u_a", uid: "a", client: "app", appVersion: "0.14.2", now: NOW + 60_000 }), false, "a second report the same day costs nothing");
  await U.recordPresence(db, { key: "u_a", uid: "a", client: "web", now: NOW - 3 * DAY });
  await U.recordPresence(db, { key: "u_b", uid: "b", client: "web", now: NOW });
  await U.recordPresence(db, { key: "u_c", uid: "c", client: "app", now: NOW - 10 * DAY });
  await U.recordPresence(db, { key: U.visitorKey(null, "g".repeat(24)), client: "web", now: NOW - DAY });

  const r = await U.usageReport(db, NOW);
  assert.deepEqual(plain(r.windows.today), { app: 1, web: 1, both: 0, total: 2 });
  assert.deepEqual(plain(r.windows.week), { app: 1, web: 3, both: 1, total: 3 }, "a used both this week and counts once in the total");
  assert.deepEqual(plain(r.windows.month), { app: 2, web: 3, both: 1, total: 4 });
  assert.equal(r.daily.length, 14);
  assert.deepEqual(plain(r.daily.at(-1)), { day: "2026-12-21", app: 1, web: 1 });
  assert.deepEqual(plain(r.daily.at(-4)), { day: "2026-12-18", app: 0, web: 1 });
  assert.deepEqual(plain(r.appVersions), [{ version: "0.14.2", people: 1 }, { version: "unknown", people: 1 }]);
  assert.equal(r.everOnApp, 2);
  assert.equal(r.everOnWeb, 3);
  assert.equal(r.registeredUsers, 3);
  assert.deepEqual(plain(r.appInstalls), { devices: 2, people: 1, activeThisMonth: 1 });
  assert.equal(r.trackingSince, "2026-12-11");

  // Routes and wiring.
  const ping = fs.readFileSync("app/api/metrics/ping/route.ts", "utf8");
  assert.match(ping, /status: 204/, "the ping never disturbs the page");
  assert.match(ping, /verifyIdToken/);
  const admin = fs.readFileSync("app/api/admin/usage/route.ts", "utf8");
  assert.match(admin, /isAdmin !== true\) throw new HttpError\(403/, "admins only");
  assert.match(fs.readFileSync("app/api/feed/for-you/route.ts", "utf8"), /detectClient\([\s\S]*=== "app"\)\s*\n\s*await recordPresence/);
  assert.match(fs.readFileSync("app/layout.tsx", "utf8"), /<UsagePing \/>/);
  const dash = fs.readFileSync("components/admin/SuperAdminDashboard.tsx", "utf8");
  assert.match(dash, /\{ label: "Usage", value: "usage" \}/);
  assert.match(dash, /tab === "usage" && <AdminUsageTab \/>/);
  assert.doesNotMatch(fs.readFileSync("firestore.rules", "utf8"), /usagePresence|usageDays/, "server-only: no client rule opens them");
  console.log("Usage metrics tests passed");
})().catch((error) => { console.error(error); process.exit(1); });

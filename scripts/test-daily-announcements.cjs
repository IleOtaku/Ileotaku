"use strict";
/** The daily 12:00 WAT broadcast: the message list, which day gets which, and the send-once job. */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const list = loadTs("lib/dailyAnnouncements.ts");
const { DAILY_ANNOUNCEMENTS: all } = list;

// The list itself: 100, distinct, short enough for a notification, links inside the app, no emoji.
assert.equal(all.length, 100);
assert.equal(new Set(all.map((m) => m.title)).size, 100, "Titles are all different.");
for (const m of all) {
  assert.ok(m.title.length <= 60, `Title too long: ${m.title}`);
  assert.ok(m.body.length >= 40 && m.body.length <= 240, `Body length: ${m.title}`);
  assert.match(m.link, /^\/(?!\/)[\w\-./?=&#%]*$/, `Link must stay inside the app: ${m.link}`);
  assert.doesNotMatch(m.title + m.body, /\p{Extended_Pictographic}/u, `No emoji: ${m.title}`);
}

// Day selection: the start date is #1, it advances by one a day, wraps after 100, WAT dates.
assert.equal(list.dailyIndex("2026-12-21"), 0);
assert.equal(list.dailyIndex("2026-12-22"), 1);
assert.equal(list.dailyIndex("2027-03-31"), 100 % 100);
assert.equal(list.dailyIndex("2026-12-20"), 99);
assert.equal(list.watDate(Date.parse("2026-12-21T23:30:00Z")), "2026-12-22", "WAT is an hour ahead.");
const at = (iso) => list.upcomingDaily(Date.parse(iso), 2).map((m) => m.date);
assert.deepEqual(at("2026-12-21T10:59:00Z"), ["2026-12-21", "2026-12-22"], "Before noon WAT, today's is next.");
assert.deepEqual(at("2026-12-21T11:00:00Z"), ["2026-12-22", "2026-12-23"], "From noon WAT, tomorrow's is next.");
assert.deepEqual(at("2026-12-21T23:30:00Z"), ["2026-12-22", "2026-12-23"], "After midnight WAT, the new day's message is next.");

(async () => {
  const deliveries = [];
  const mocks = {
    "@/lib/server/firebaseAdmin": { HttpError },
    "@/lib/server/announcementDelivery": { deliverAnnouncement: async (_db, input) => { deliveries.push(input); return { recipientCount: 3, pushSent: 2 }; } },
  };
  const lib = loadTs("lib/server/dailyBroadcast.ts", mocks);
  const fake = createFakeFirestore({ "users/a": {}, "users/b": {} });

  const early = await lib.runDailyBroadcast(fake.db, Date.parse("2026-12-21T10:30:00Z"));
  assert.equal(early.reason, "too-early");
  assert.equal(deliveries.length, 0);

  const noon = Date.parse("2026-12-21T11:02:00Z");
  const sent = await lib.runDailyBroadcast(fake.db, noon);
  assert.equal(sent.status, "sent");
  assert.equal(sent.index, 0);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].announcementId, "daily-2026-12-21");
  assert.equal(deliveries[0].target, "everyone");
  assert.equal(deliveries[0].title, all[0].title);
  const record = fake.get("announcements/daily-2026-12-21");
  assert.equal(record.state, "sent");
  assert.equal(record.recipientCount, 3);

  const again = await lib.runDailyBroadcast(fake.db, noon + 20 * 60_000);
  assert.equal(again.reason, "already-sent", "The backup run doesn't send twice.");
  assert.equal(deliveries.length, 1);

  // A run that crashed mid-send can be retried after 15 minutes, not before.
  fake.put("announcements/daily-2026-12-22", { state: "sending", claimedAt: "2026-12-22T11:00:00.000Z" });
  assert.equal((await lib.runDailyBroadcast(fake.db, Date.parse("2026-12-22T11:05:00Z"))).reason, "in-progress");
  assert.equal((await lib.runDailyBroadcast(fake.db, Date.parse("2026-12-22T11:20:00Z"))).status, "sent");
  assert.equal(deliveries.length, 2);

  // The switch: on by default, only a Super Admin can change it, and off means nothing goes out.
  assert.equal((await lib.getDailyBroadcast(fake.db)).enabled, true);
  await assert.rejects(lib.setDailyBroadcast(fake.db, { uid: "x", isSuperAdmin: false }, false), /Super Admin/);
  await assert.rejects(lib.setDailyBroadcast(fake.db, { uid: "s", isSuperAdmin: true }, "no"), /on or off/);
  await lib.setDailyBroadcast(fake.db, { uid: "s", displayName: "Sam", isSuperAdmin: true }, false);
  assert.equal((await lib.runDailyBroadcast(fake.db, Date.parse("2026-12-23T11:01:00Z"))).reason, "off");
  assert.equal(deliveries.length, 2);
  await lib.setDailyBroadcast(fake.db, { uid: "s", isSuperAdmin: true }, true);
  assert.equal((await lib.runDailyBroadcast(fake.db, Date.parse("2026-12-23T11:01:00Z"))).status, "sent");

  // The cron route only runs for GitHub's signed token (or CRON_SECRET).
  const route = loadTs("app/api/cron/daily-announcement/route.ts", {
    "@/lib/server/firebaseAdmin": { adminDb: () => fake.db },
    "@/lib/server/dailyBroadcast": { runDailyBroadcast: async () => ({ status: "skipped", date: "d", reason: "already-sent" }) },
    "@/lib/server/githubOidc": { bearerMatches: (h, s) => !!s && h === "Bearer " + s, verifyGithubWorkflow: async (_t, opts) => opts.workflow === "daily-announcement.yml" && _t === "gh" },
  }, { Response, Request, process: { env: { CRON_SECRET: "sek" } } });
  const post = (auth) => route.POST(new Request("https://x.test/api/cron/daily-announcement", { method: "POST", headers: auth ? { Authorization: auth } : {} }));
  assert.equal((await post()).status, 401);
  assert.equal((await post("Bearer wrong")).status, 401);
  assert.equal((await post("Bearer gh")).status, 200);
  assert.equal((await post("Bearer sek")).status, 200);

  console.log("Daily broadcast tests passed.");
})().catch((error) => { console.error(error); process.exit(1); });

"use strict";
// Anti-cheat: scoring and decisions (lib/antiCheat.ts), the server recorder (warn → hold → case →
// admin alert), the rate guard, forged-body detection, hold enforcement on spending routes, and the
// admin review route (ban / clear as a mistake / flag), against an in-memory Firestore.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const ac = loadTs("lib/antiCheat.ts");
const read = (p) => fs.readFileSync(p, "utf8");
const DAY = 86_400_000;
const now = Date.parse("2026-12-08T12:00:00Z");

/* --------------------------------------------------------------- policy */
const ev = (kind, at) => ({ at: new Date(at).toISOString(), kind, weight: ac.SIGNALS[kind].weight, route: "t" });
assert.equal(ac.scoreOf([ev("rate_abuse", now), ev("tampered_request", now - DAY)], now), 30);
assert.equal(ac.scoreOf([ev("economy_exploit", now - 8 * DAY)], now), 0, "old signals fall out of the window");
assert.equal(ac.decide({ score: 10, critical: false, onHold: false, staff: false, now }), "none");
assert.equal(ac.decide({ score: ac.WARN_AT, critical: false, onHold: false, staff: false, now }), "warn");
assert.equal(ac.decide({ score: ac.WARN_AT, critical: false, onHold: false, staff: false, warnedAt: new Date(now - 3600_000).toISOString(), now }), "none", "one warning a day");
assert.equal(ac.decide({ score: ac.HOLD_AT, critical: false, onHold: false, staff: false, now }), "hold");
assert.equal(ac.decide({ score: 0, critical: true, onHold: false, staff: false, now }), "hold", "payment fraud holds at once");
assert.equal(ac.decide({ score: 500, critical: true, onHold: false, staff: true, now }), "staff_case", "staff are never held automatically");
assert.equal(ac.decide({ score: 500, critical: true, onHold: true, staff: false, now }), "evidence");
assert.equal(ac.onCheatHold({ antiCheatHold: { caseId: "c1" } }), true);
assert.equal(ac.onCheatHold({ antiCheatHold: null }), false);
for (const [, [n, s]] of Object.entries(ac.RATE_LIMITS)) assert.ok(n >= 10 && s >= 60, "limits stay far above human speed");

/* --------------------------------------------------------------- harness */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
function harness(initial) {
  const fake = createFakeFirestore(initial);
  const authenticate = async (request) => {
    const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    if (!token) throw new HttpError(401, "Please sign in again.");
    const snap = await fake.db.collection("users").doc(token).get();
    if (!snap.exists) throw new HttpError(403, "Account not found.");
    return { uid: token, profile: snap.data() };
  };
  const handle = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e instanceof HttpError) return Response.json({ success: false, message: e.message }, { status: e.status });
      throw e;
    }
  };
  const firebaseAdmin = { HttpError, adminDb: () => fake.db, authenticate, handle };
  const mocks = {
    "firebase-admin/firestore": { FieldValue },
    "firebase-admin/auth": { getAuth: () => ({ verifyIdToken: async (token) => ({ uid: token }) }) },
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "./firebaseAdmin": firebaseAdmin,
    "@/types": { NotificationType: { ANNOUNCEMENT: "ANNOUNCEMENT", RESTRICTION_LIFTED: "RESTRICTION_LIFTED" } },
  };
  const globals = { process: { env: {} }, Response, Request };
  const server = loadTs("lib/server/antiCheat.ts", mocks, globals);
  const routes = {
    admin: loadTs("app/api/admin/anticheat/route.ts", mocks, globals),
    buy: loadTs("app/api/packs/buy/route.ts", mocks, globals),
  };
  const post = (name, uid, body) => routes[name].POST(new Request(`https://t.local/${name}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(uid ? { Authorization: `Bearer ${uid}` } : {}) }, body: JSON.stringify(body),
  }));
  const get = async (col, id) => (await fake.db.collection(col).doc(id).get()).data();
  const notes = async (uid) => (await fake.db.collection("users").doc(uid).collection("notifications").get()).docs.map((d) => d.data());
  return { fake, server, post, get, notes };
}

const users = {
  "users/cheater": { displayName: "Cheater", handle: "cheat", email: "c@x.dev", coins: 5000, paidCoins: 5000, bonusCoins: 0, isPlatinum: true, platinumUntil: "2099-01-01T00:00:00Z" },
  "users/honest": { displayName: "Honest", email: "h@x.dev" },
  "users/boss": { displayName: "Boss", isAdmin: true },
  "users/mod": { displayName: "Mod", isAdmin: true, adminType: "moderator" },
};

(async () => {
  /* ------------------------------------------------ warn, then hold */
  let h = harness(users);
  assert.equal(await h.server.recordSignal("cheater", "tampered_request", { route: "packs/buy", detail: "sent priceCoins" }), "none");
  assert.equal(await h.server.recordSignal("cheater", "rate_abuse", { route: "gifts/send" }), "warn");
  let n = await h.notes("cheater");
  assert.equal(n.length, 1);
  assert.match(n[0].title, /warning/i);
  assert.equal((await h.get("users", "cheater")).antiCheatWarnedAt !== undefined, true);
  assert.equal(await h.server.recordSignal("cheater", "economy_exploit", { route: "gifts/send", detail: "gift to self" }), "none", "no second warning the same day");
  assert.equal(await h.server.recordSignal("cheater", "economy_exploit", { route: "gifts/send" }), "hold", "score 110 ≥ 100");
  let u = await h.get("users", "cheater");
  assert.ok(u.antiCheatHold?.caseId, "account on hold");
  assert.ok(Date.parse(u.suspendedUntil) > Date.now() + 29 * DAY, "suspended while it's reviewed");
  const caseId = u.antiCheatHold.caseId;
  let c = await h.get("cheatCases", caseId);
  assert.equal(c.status, "open");
  assert.equal(c.uid, "cheater");
  assert.equal(c.held, true);
  assert.equal(c.signals.length, 4, "the whole trail goes to the case");
  assert.equal((await h.notes("boss")).some((x) => /Anti-cheat case/.test(x.title)), true, "admins are alerted");
  assert.equal((await h.notes("mod")).length, 1);
  assert.equal((await h.notes("cheater")).some((x) => /on hold/i.test(x.title)), true, "the person is told");
  // More signals while on hold are added to the same case, not new ones.
  assert.equal(await h.server.recordSignal("cheater", "rate_abuse", { route: "feed/engage" }), "evidence");
  c = await h.get("cheatCases", caseId);
  assert.equal(c.signals.length, 5);
  assert.equal((await h.fake.db.collection("cheatCases").get()).size, 1);

  // A held account can't spend.
  let r = await h.post("buy", "cheater", { packId: "christmas-2026" });
  assert.equal(r.status, 423, "hold blocks purchases");
  assert.equal((await h.get("users", "cheater")).coins, 5000);

  /* ------------------------------------------- admin clears it as a mistake */
  r = await h.post("admin", "honest", { action: "clear", caseId });
  assert.equal(r.status, 403, "admins only");
  r = await h.post("admin", "boss", { action: "clear", caseId, note: "rate limit misfire" });
  assert.equal(r.status, 200, await r.clone().text());
  u = await h.get("users", "cheater");
  assert.equal(u.antiCheatHold, undefined, "hold lifted");
  assert.equal(u.suspendedUntil, undefined, "suspension lifted");
  assert.equal(u.antiCheatWarnedAt, undefined);
  assert.equal((await h.get("cheatScores", "cheater")).score, 0, "score reset");
  c = await h.get("cheatCases", caseId);
  assert.equal(c.status, "cleared");
  assert.equal(c.resolvedBy, "boss");
  assert.equal((await h.notes("cheater")).some((x) => /all clear/i.test(x.title) && /carry on/.test(x.body)), true, "apology sent");
  r = await h.post("admin", "boss", { action: "ban", caseId, note: "late" });
  assert.equal(r.status, 409, "a closed case can't be reopened by accident");

  /* --------------------------------------------- critical fraud → ban */
  h = harness({ ...users, "users/cheater": { ...users["users/cheater"], suspendedUntil: new Date(Date.now() + 90 * DAY).toISOString() } });
  assert.equal(await h.server.recordSignal("cheater", "payment_fraud", { route: "paystack/settle", detail: "foreign_reference ref_1" }), "hold");
  u = await h.get("users", "cheater");
  assert.ok(Date.parse(u.suspendedUntil) > Date.now() + 80 * DAY, "an existing longer suspension is kept");
  const fraudCase = u.antiCheatHold.caseId;
  r = await h.post("admin", "cheater", { action: "ban", caseId: fraudCase, note: "x" });
  assert.equal(r.status, 403);
  r = await h.post("admin", "boss", { action: "ban", caseId: fraudCase, note: "Claimed someone else's payment" });
  assert.equal(r.status, 200);
  u = await h.get("users", "cheater");
  assert.equal(u.isBanned, true);
  assert.match(u.bannedReason, /Anti-cheat/);
  assert.equal(u.antiCheatHold, undefined);
  assert.equal((await h.get("bannedEmails", "cheater")).email, "c@x.dev");
  assert.equal((await h.get("cheatCases", fraudCase)).status, "banned");
  assert.equal(await h.server.recordSignal("cheater", "rate_abuse", { route: "x" }), "none", "banned accounts are left alone");

  /* --------------------------------- clearing restores an earlier suspension */
  const earlier = new Date(Date.now() + 90 * DAY).toISOString();
  h = harness({ ...users, "users/honest": { ...users["users/honest"], suspendedUntil: earlier } });
  await h.server.recordSignal("honest", "payment_fraud", { route: "paystack/settle" });
  const hc = (await h.get("users", "honest")).antiCheatHold.caseId;
  await h.post("admin", "boss", { action: "clear", caseId: hc });
  assert.equal((await h.get("users", "honest")).suspendedUntil, earlier, "the moderator's suspension comes back");

  /* ------------------------------------------- staff and admin flags */
  h = harness(users);
  assert.equal(await h.server.recordSignal("mod", "payment_fraud", { route: "paystack/settle" }), "staff_case");
  assert.equal((await h.get("users", "mod")).antiCheatHold, undefined, "staff never held automatically");
  assert.equal(await h.server.recordSignal("mod", "payment_fraud", { route: "paystack/settle" }), "evidence", "one open staff case");
  const staffCase = (await h.get("cheatScores", "mod")).staffCaseId;
  r = await h.post("admin", "mod", { action: "clear", caseId: staffCase });
  assert.equal(r.status, 403, "nobody reviews their own case");
  r = await h.post("admin", "boss", { action: "flag", uid: "honest" });
  assert.equal(r.status, 400, "a flag needs a reason");
  r = await h.post("admin", "boss", { action: "flag", uid: "honest", note: "Reported for selling accounts" });
  assert.equal((await r.json()).decision, "hold");
  assert.ok((await h.get("users", "honest")).antiCheatHold, "flagged account goes on hold");
  r = await h.post("admin", "boss", { action: "flag", uid: "boss", note: "x" });
  assert.equal(r.status, 400);

  /* ----------------------------------------------- rate guard + forged */
  h.server.resetRateState();
  assert.equal(h.server.rateExceeded("k", 3, 60_000, 1000), false);
  h.server.rateExceeded("k", 3, 60_000, 1001); h.server.rateExceeded("k", 3, 60_000, 1002);
  assert.equal(h.server.rateExceeded("k", 3, 60_000, 1003), true);
  assert.equal(h.server.rateExceeded("k", 3, 60_000, 70_000), false, "window slides");
  h = harness(users);
  h.server.resetRateState();
  let blocked = 0;
  for (let i = 0; i < ac.RATE_LIMITS.buy[0] + 5; i++) {
    try { await h.server.guardRate("honest", "buy", "packs/buy"); } catch (e) { assert.equal(e.status, 429); blocked++; }
  }
  assert.equal(blocked, 5);
  const score = await h.get("cheatScores", "honest");
  assert.equal(score.events.filter((e) => e.kind === "rate_abuse").length, 1, "reported once a minute, not per request");
  assert.deepEqual(h.server.forgedKeysIn({ packId: "a", priceCoins: 1, until: "x" }), ["priceCoins", "until"]);
  assert.deepEqual(h.server.forgedKeysIn({ coins: 5 }, ["coins"]), []);
  assert.equal(await h.server.flagForgedBody("honest", { packId: "x" }, "packs/buy"), false);
  assert.equal(await h.server.flagForgedBody("honest", { packId: "x", priceCoins: 1 }, "packs/buy"), true);

  /* ------------------------------------------------------- wiring */
  for (const f of ["app/api/gifts/send/route.ts", "app/api/tip-creator/route.ts", "app/api/packs/buy/route.ts", "app/api/coins/store/route.ts",
    "app/api/coins/boost/route.ts", "app/api/chapters/unlock/route.ts", "app/api/entitlements/coins/route.ts", "app/api/feed/repost/route.ts"]) {
    assert.match(read(f), /antiCheatGate|assertNotOnHold|onCheatHold/, `${f} refuses held accounts`);
  }
  for (const f of ["app/api/feed/engage/route.ts", "app/api/feed/vote/route.ts", "app/api/oba/flair/route.ts", "app/api/packs/equip/route.ts"])
    assert.match(read(f), /guardRate|antiCheatGate/, `${f} is rate guarded`);
  assert.match(read("app/api/paystack/settle/route.ts"), /payment_fraud/);
  assert.match(read("app/api/paystack/webhook/route.ts"), /payment_fraud/);
  assert.match(read("lib/server/settlePaystackCharge.ts"), /"underpaid"/);
  assert.match(read("lib/server/creatorLedger.ts"), /on hold for review/);
  const rules = read("firestore.rules");
  assert.match(rules, /match \/cheatCases\/\{caseId\}/);
  assert.match(rules, /get\('antiCheatHold', null\) == resource\.data\.get\('antiCheatHold', null\)/);
  assert.match(read("components/admin/SuperAdminDashboard.tsx"), /AdminAntiCheatTab/);
  console.log("anti-cheat: ok");
})().catch((e) => { console.error(e); process.exit(1); });

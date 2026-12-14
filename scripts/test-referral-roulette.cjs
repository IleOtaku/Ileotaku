"use strict";
// Referral roulette: one spin per invited friend who buys Platinum/Oba within 30 days of joining,
// unlocked once the payment clears 7 days without a refund or chargeback. Prizes are
// Platinum-features passes only: never credits, never pool money, never client-writable.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");
const read = (p) => fs.readFileSync(p, "utf8");
const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();

/* --------------------------------------------------------------- prizes */
const R = loadTs("lib/referralRoulette.ts");
assert.equal(R.ROULETTE_TOTAL_WEIGHT, 100, "published odds add up to 100%");
assert.equal(JSON.stringify(R.ROULETTE_PRIZES.map((p) => [p.id, p.weight])),
  JSON.stringify([["30m", 25], ["2h", 20], ["6h", 15], ["1d", 15], ["2d", 10], ["5d", 9], ["7d", 4], ["14d", 2]]));
const counts = {};
for (let roll = 0; roll < 100; roll++) { const p = R.prizeForRoll(roll); counts[p.id] = (counts[p.id] ?? 0) + 1; }
for (const p of R.ROULETTE_PRIZES) assert.equal(counts[p.id], p.weight, `every roll maps to ${p.id} exactly ${p.weight} times`);
assert.equal(R.prizeForRoll(0).id, "30m");
assert.equal(R.prizeForRoll(99).id, "14d");
assert.throws(() => R.prizeForRoll(100));
assert.throws(() => R.prizeForRoll(-1));
assert.throws(() => R.prizeForRoll(1.5));
assert.equal(R.REFERRAL_PURCHASE_WINDOW_DAYS, 30);
assert.equal(R.REFERRAL_CLEARANCE_DAYS, 7);

/* ----------------------------------------------------------- pass window */
const now = Date.parse("2026-12-14T12:00:00.000Z");
let w = R.passWindowFor({}, 2 * HOUR, now);
assert.equal(w.from, iso(now), "no membership: starts now");
assert.equal(w.until, iso(now + 2 * HOUR));
w = R.passWindowFor({ isPlatinum: true, platinumUntil: iso(now + 3 * DAY) }, DAY, now);
assert.equal(w.from, iso(now + 3 * DAY), "paid Platinum: the pass waits until it ends");
w = R.passWindowFor({ isPlatinum: false, platinumUntil: iso(now + 3 * DAY) }, DAY, now);
assert.equal(w.from, iso(now), "a lapsed flag doesn't push the pass back");
w = R.passWindowFor({ obaUntil: iso(now + 10 * DAY) }, DAY, now);
assert.equal(w.from, iso(now + 10 * DAY), "Oba: starts after it");
w = R.passWindowFor({ platinumPassUntil: iso(now + 5 * HOUR) }, DAY, now);
assert.equal(w.until, iso(now + 5 * HOUR + DAY), "passes stack");
w = R.passWindowFor({ platinumPassUntil: iso(now - DAY) }, DAY, now);
assert.equal(w.from, iso(now), "an expired pass doesn't count");

/* ----------------------------------------------- features on, money off */
const passOnly = { uid: "u", platinumPassUntil: iso(Date.now() + DAY) };
const seen = R.withPlatinumPass(passOnly);
assert.equal(seen.isPlatinum, true, "the app sees Platinum features");
assert.equal(seen.platinumViaPass, true, "marked as a pass");
assert.equal(R.withPlatinumPass({ platinumPassUntil: iso(Date.now() - 1) }).isPlatinum, undefined, "expired pass does nothing");
const paid = { isPlatinum: true, platinumUntil: iso(Date.now() + 2 * DAY), platinumPassUntil: iso(Date.now() + DAY) };
assert.equal(R.withPlatinumPass(paid), paid, "a paying member is left alone");
const { platinumActiveNow } = loadTs("lib/earlyAccess.ts");
assert.equal(platinumActiveNow(passOnly), true, "server feature gates accept a pass");
assert.equal(platinumActiveNow({ platinumPassUntil: iso(Date.now() - 1) }), false);
const { hasPlatinumPerks } = loadTs("lib/oba.ts");
assert.equal(hasPlatinumPerks(passOnly), true, "public perks (tagline) show for a pass");
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const serverMocks = { "firebase-admin/firestore": { FieldValue }, "./firebaseAdmin": { HttpError, adminDb: () => null } };
const credits = loadTs("lib/server/platinumCredits.ts", serverMocks);
assert.equal(credits.hasPaidPlatinumNow(passOnly), false, "a pass never unlocks Platinum credits");
assert.equal(credits.hasPaidPlatinumNow(seen), true, "(sanity: the in-memory copy is never sent to the server)");
const pool = loadTs("lib/server/platinumPool.ts", serverMocks);
assert.equal(pool.hasPaidPlatinum(passOnly), false, "a pass is never a paid member for the pool");
assert.match(read("lib/platinumCredits.ts"), /profile\.platinumViaPass\) return false/, "client credits hidden for a pass");
assert.match(read("components/pricing/HeroAndPlans.tsx"), /isPlatinum === true && !profile\.platinumViaPass/, "a pass holder can still subscribe");
assert.match(read("hooks/useAuth.ts"), /withPlatinumPass\(withObaPlatinum\(profile\)\)/);
// Rules: a pass counts for Platinum-gated features, and no client can write one.
const rules = read("firestore.rules");
assert.match(rules, /u\.get\('platinumPassUntil', null\) is string && u\.platinumPassUntil > isoNow\(\)/);
assert.match(rules, /p\.get\('platinumPassUntil', null\) == null/);
assert.match(rules, /next\.get\('platinumPassUntil', null\) == prev\.get\('platinumPassUntil', null\)/);
assert.match(read("app/api/apply-referral/route.ts"), /refereeJoinedAt: new Date\(joinedAt\)\.toISOString\(\)/);

/* ---------------------------------------------------------- clearance */
const S = loadTs("lib/server/referralRoulette.ts", { "./firebaseAdmin": { HttpError } });
const c = (src, charge, ctl) => S.clearanceOf(src, charge, ctl).state;
assert.equal(c("paystack", {}), "clear");
assert.equal(c("paystack", undefined), "wait");
assert.equal(c("paystack", { refundStatus: "processed" }), "void");
assert.equal(c("paystack", { refundStatus: "pending" }), "wait");
assert.equal(c("paystack", { refundStatus: "failed" }), "clear", "a failed refund leaves the payment standing");
assert.equal(c("paystack", { disputeStatus: "open" }), "wait");
assert.equal(c("paystack", { disputeStatus: "lost" }), "void");
assert.equal(c("paystack", { disputeStatus: "won" }), "clear");
assert.equal(c("coins", undefined, {}), "clear");
assert.equal(c("coins", undefined, { coinRefundHold: true }), "wait");
assert.equal(c("coins", undefined, { coinRefundReviewRequired: true }), "wait");
assert.equal(c("gift", {}, {}), "void");

const joined = Date.parse("2026-11-01T00:00:00.000Z");
const slice = (source, ref, at, extra = {}) => ({ source, sourceRef: ref, createdAt: iso(at), totalKobo: 200000, ...extra });
assert.equal(S.qualifyingPurchase([slice("paystack", "a", joined + 31 * DAY)], joined), null, "too late");
assert.equal(S.qualifyingPurchase([slice("paystack", "a", joined - DAY)], joined), null, "before joining");
assert.equal(S.qualifyingPurchase([slice("paystack", "a", joined + DAY, { totalKobo: 0 })], joined), null, "no money, no spin");
assert.equal(S.qualifyingPurchase([slice("paystack", "b", joined + 9 * DAY), slice("coins", "a", joined + 2 * DAY)], joined).sourceRef, "a", "the first purchase");

/* --------------------------------------------------------- the route */
function harness(initial, roll = 0) {
  const fake = createFakeFirestore(initial);
  const signals = [];
  const firebaseAdmin = {
    HttpError,
    adminDb: () => fake.db,
    async authenticate(request) {
      const uid = (request.headers.get("authorization") || "").replace(/^Bearer /, "");
      if (!uid) throw new HttpError(401, "Please sign in again.");
      return { uid, profile: (await fake.db.collection("users").doc(uid).get()).data() ?? {} };
    },
    async handle(fn) {
      try { return await fn(); } catch (e) {
        if (e instanceof HttpError) return Response.json({ success: false, message: e.message }, { status: e.status });
        throw e;
      }
    },
  };
  const mocks = {
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "./firebaseAdmin": firebaseAdmin,
    "firebase-admin/firestore": { FieldValue },
    "node:crypto": { randomInt: (lo, hi) => { assert.equal(lo, 0); assert.equal(hi, 100); return roll; } },
    "@/lib/server/antiCheat": {
      assertNotOnHold(p) { if (p?.antiCheatHold) throw new HttpError(423, "On hold."); },
      async flagForgedBody(uid, body) { if (body && "prizeId" in body) signals.push(uid); return false; },
    },
  };
  const route = loadTs("app/api/referrals/rewards/route.ts", mocks, { Response, Request });
  const call = async (uid, body) => {
    const res = await route[body ? "POST" : "GET"](new Request("https://t.local/api/referrals/rewards", {
      method: body ? "POST" : "GET",
      headers: { ...(uid ? { Authorization: `Bearer ${uid}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }));
    return { status: res.status, body: await res.json() };
  };
  return { fake, call, signals };
}

(async () => {
  const t = Date.now();
  const claim = (friend, joinedAt, extra = {}) => ({ newUid: friend, referrerUid: "ref", code: "IOABC", createdAt: iso(joinedAt + HOUR), refereeJoinedAt: iso(joinedAt), ...extra });
  const h = harness({
    "users/ref": { displayName: "Referrer", isPlatinum: true, platinumUntil: iso(t + 2 * DAY) },
    "users/clean": { displayName: "Clean Friend", handle: "clean" },
    "users/fresh": { displayName: "Fresh Friend" },
    "users/refunded": { displayName: "Refunded Friend" },
    "users/disputed": { displayName: "Disputed Friend" },
    "users/coiny": { displayName: "Coin Friend" },
    "users/late": { displayName: "Late Friend" },
    "users/never": { displayName: "Never Bought" },
    "users/other": { displayName: "Someone else" },
    // Paid 10 days ago by card: cleared.
    "referralClaims/clean": claim("clean", t - 20 * DAY),
    "platinumRevenue/ps_c1_2026-12": slice("paystack", "c1", t - 10 * DAY, { uid: "clean" }),
    "platinumRevenue/ps_c1_2027-01": slice("paystack", "c1", t - 10 * DAY, { uid: "clean" }),
    "paystackCharges/c1": { uid: "clean", kind: "platinum" },
    // Paid 2 days ago: still waiting.
    "referralClaims/fresh": claim("fresh", t - 5 * DAY),
    "platinumRevenue/ps_f1_2026-12": slice("paystack", "f1", t - 2 * DAY, { uid: "fresh" }),
    "paystackCharges/f1": { uid: "fresh", kind: "platinum" },
    // Refunded: void.
    "referralClaims/refunded": claim("refunded", t - 20 * DAY),
    "platinumRevenue/ps_r1_2026-12": slice("paystack", "r1", t - 9 * DAY, { uid: "refunded" }),
    "paystackCharges/r1": { uid: "refunded", kind: "platinum", refundStatus: "processed" },
    // Disputed and still open: waits.
    "referralClaims/disputed": claim("disputed", t - 20 * DAY),
    "platinumRevenue/ps_d1_2026-12": slice("paystack", "d1", t - 9 * DAY, { uid: "disputed" }),
    "paystackCharges/d1": { uid: "disputed", kind: "platinum", disputeStatus: "open" },
    // Paid with coins 8 days ago (legacy claim without refereeJoinedAt): cleared.
    "referralClaims/coiny": { newUid: "coiny", referrerUid: "ref", createdAt: iso(t - 15 * DAY) },
    "platinumRevenue/coin_tx1_2026-12": slice("coins", "tx1", t - 8 * DAY, { uid: "coiny" }),
    // Bought 40 days after joining: no spin, and never looked at again.
    "referralClaims/late": claim("late", t - 50 * DAY),
    "platinumRevenue/ps_l1_2026-12": slice("paystack", "l1", t - 10 * DAY, { uid: "late" }),
    "referralClaims/never": claim("never", t - 45 * DAY),
    // Someone else's friend.
    "referralClaims/other": { newUid: "other", referrerUid: "someone", createdAt: iso(t - 20 * DAY), refereeJoinedAt: iso(t - 20 * DAY) },
    "platinumRevenue/ps_o1_2026-12": slice("paystack", "o1", t - 10 * DAY, { uid: "other" }),
    "paystackCharges/o1": { uid: "other", kind: "platinum" },
  }, 99);

  assert.equal((await h.call(null)).status, 401);
  let r = await h.call("ref");
  assert.equal(r.status, 200);
  const byFriend = Object.fromEntries(r.body.spins.map((s) => [s.id, s]));
  assert.equal(r.body.invited, 7);
  assert.equal(JSON.stringify(Object.keys(byFriend).sort()), JSON.stringify(["clean", "coiny", "disputed", "fresh", "refunded"]));
  assert.equal(byFriend.clean.status, "ready");
  assert.equal(byFriend.clean.friendName, "Clean Friend");
  assert.equal(byFriend.clean.friendHandle, "clean");
  assert.equal(byFriend.coiny.status, "ready", "coin-paid Platinum counts");
  assert.equal(byFriend.fresh.status, "pending");
  assert.equal(byFriend.fresh.unlocksAt, iso(t - 2 * DAY + 7 * DAY), "unlocks 7 days after the payment");
  assert.equal(byFriend.disputed.status, "pending", "an open chargeback waits");
  assert.equal(byFriend.refunded.status, "void");
  assert.match(byFriend.refunded.voidReason, /refunded/);
  assert.equal(r.body.spins[0].status, "ready", "ready spins first");
  assert.equal(h.fake.get("referralClaims/late").spinCheck, "none", "late buyers are marked and skipped");
  assert.equal(h.fake.get("referralClaims/never").spinCheck, "none");
  assert.equal(h.fake.get("referralSpins/other"), undefined, "never someone else's friend");
  assert.equal(h.fake.get("referralSpins/clean").sourceRef, "c1", "one spin per friend, not per revenue slice");

  // Spinning: the server draws the prize; the referrer's paid Platinum runs first.
  r = await h.call("ref", { spinId: "clean", prizeId: "14d" });
  assert.equal(r.status, 200);
  assert.equal(r.body.prizeId, "14d", "roll 99 is the 14-day prize");
  assert.equal(r.body.passFrom, iso(t + 2 * DAY), "starts after their paid Platinum");
  assert.equal(r.body.passUntil, iso(t + 16 * DAY));
  assert.equal(h.signals.length, 1, "a request naming a prize is flagged");
  let user = h.fake.get("users/ref");
  assert.equal(user.platinumPassUntil, iso(t + 16 * DAY));
  assert.equal(user.platinumUntil, iso(t + 2 * DAY), "paid Platinum untouched");
  assert.equal(user.isPlatinum, true);
  assert.equal(user.coins, undefined, "no coins");
  assert.equal(h.fake.get("referralSpins/clean").status, "spun");

  assert.equal((await h.call("ref", { spinId: "clean" })).status, 409, "a spin works once");
  assert.equal((await h.call("ref", { spinId: "fresh" })).status, 409, "not before it unlocks");
  assert.equal((await h.call("ref", { spinId: "refunded" })).status, 409);
  assert.equal((await h.call("ref", { spinId: "disputed" })).status, 409, "not while disputed");
  assert.equal((await h.call("ref", { spinId: "nope" })).status, 404);
  assert.equal((await h.call("ref", { spinId: "../users/ref" })).status, 400);
  assert.equal((await h.call("ref", {})).status, 400);
  assert.equal((await h.call("other", { spinId: "coiny" })).status, 404, "only the referrer can spin");

  // A refund that lands after the spin unlocked but before it's used voids it at spin time.
  h.fake.db.collection("coinWalletControls").doc("coiny");
  await h.fake.db.collection("coinWalletControls").doc("coiny").set({ coinRefundHold: true });
  assert.equal((await h.call("ref", { spinId: "coiny" })).status, 409, "under review: wait");
  await h.fake.db.collection("coinWalletControls").doc("coiny").set({ coinRefundHold: false, coinRefundReviewRequired: false });
  r = await h.call("ref", { spinId: "coiny" });
  assert.equal(r.status, 200);
  assert.equal(r.body.passFrom, iso(t + 16 * DAY), "a second pass stacks on the first");
  assert.equal(h.fake.get("users/ref").platinumPassUntil, iso(t + 30 * DAY));

  await h.fake.db.collection("paystackCharges").doc("d1").set({ disputeStatus: "lost" }, { merge: true });
  await h.fake.db.collection("referralSpins").doc("disputed").set({ status: "ready" }, { merge: true });
  r = await h.call("ref", { spinId: "disputed" });
  assert.equal(r.status, 409);
  assert.match(r.body.message, /charged back/);
  assert.equal(h.fake.get("referralSpins/disputed").status, "void", "a lost chargeback voids the spin");

  // Held accounts can't spin.
  const held = harness({
    "users/ref": { antiCheatHold: { at: iso(t) } },
    "referralSpins/x": { referrerUid: "ref", refereeUid: "x", source: "paystack", sourceRef: "p", status: "ready", unlocksAt: iso(t - DAY) },
    "paystackCharges/p": {},
  });
  assert.equal((await held.call("ref", { spinId: "x" })).status, 423);

  // Fresh account, no pass: starts now; roll 0 is the 30-minute prize.
  const fresh = harness({
    "users/ref": {},
    "referralSpins/x": { referrerUid: "ref", refereeUid: "x", source: "paystack", sourceRef: "p", status: "ready", unlocksAt: iso(t - DAY) },
    "paystackCharges/p": {},
  }, 0);
  r = await fresh.call("ref", { spinId: "x" });
  assert.equal(r.body.prizeId, "30m");
  assert.ok(Math.abs(Date.parse(r.body.passUntil) - Date.parse(r.body.passFrom) - 30 * 60_000) === 0);
  assert.ok(Math.abs(Date.parse(r.body.passFrom) - Date.now()) < 5_000, "starts now");

  console.log("referral roulette tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

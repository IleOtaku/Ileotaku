"use strict";
// Oba, the tier above Platinum: catalogue and parity prices, the window that stacks on remaining
// time, the grant (Oba includes Platinum, never shortens it, switches flair on), the REAL coins
// purchase route and flair route against an in-memory Firestore, the bigger credit allowance and
// the per-member pool cap that keeps credits from ever paying out more than the member's fee.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const oba = loadTs("lib/oba.ts");
const catalog = loadTs("lib/catalog.ts");
const config = loadTs("lib/earningsConfig.ts");
const read = (p) => fs.readFileSync(p, "utf8");
const DAY = 86_400_000;

/* ------------------------------------------------------------------ pure */
assert.equal(oba.isObaTier("oba_monthly"), true);
assert.equal(oba.isObaTier("monthly"), false);
const monthly = catalog.PLATINUM_PLANS.find((p) => p.tier === "oba_monthly");
const annual = catalog.PLATINUM_PLANS.find((p) => p.tier === "oba_annual");
assert.equal(monthly.months, 1);
assert.equal(annual.months, 12);
assert.ok(monthly.priceNGN > catalog.PLATINUM_PLANS.find((p) => p.tier === "monthly").priceNGN, "Oba costs more than Platinum");
assert.equal(catalog.OBA_COIN_PRICES.oba_monthly, catalog.coinParityPrice(monthly.priceNGN));
assert.equal(catalog.OBA_COIN_PRICES.oba_annual, catalog.coinParityPrice(annual.priceNGN));
assert.ok(catalog.OBA_COIN_PRICES.oba_monthly * catalog.BEST_COIN_COST_NGN >= monthly.priceNGN, "coins never undercut cash");
assert.ok(oba.MEMBERSHIP_LIMITS.oba.credits > oba.MEMBERSHIP_LIMITS.platinum.credits);
assert.equal(oba.MEMBERSHIP_LIMITS.platinum.credits, config.PLATINUM_MONTHLY_CREDITS);

assert.equal(JSON.stringify(oba.validFlairChoice({ name: "aurora", accent: oba.ACCENTS[2] })), JSON.stringify({ name: "aurora", accent: oba.ACCENTS[2] }));
assert.equal(oba.validFlairChoice({ name: "rainbow" }), null, "unknown effect refused");
assert.equal(oba.validFlairChoice({ accent: "#123456" }), null, "only catalogue accents");
assert.equal(oba.validFlairChoice({}), null);
assert.equal(oba.validFlairChoice({ until: "2999-01-01" }), null, "can't choose your own expiry");
const now = Date.parse("2026-12-07T12:00:00Z");
assert.equal(oba.obaActiveNow({ obaUntil: new Date(now + DAY).toISOString() }, now), true);
assert.equal(oba.obaActiveNow({ obaUntil: new Date(now - 1).toISOString() }, now), false);
assert.equal(oba.obaActiveNow({ isFounder: true, isAdmin: true }, now), false, "staff don't get Oba free");

/* ------------------------------------------------------- server helpers */
const serverOba = loadTs("lib/server/oba.ts");
const at = new Date(now);
const w1 = serverOba.obaWindow({}, 1, at);
assert.equal(w1.start.getTime(), now);
const stacked = serverOba.obaWindow({ obaUntil: new Date(now + 10 * DAY).toISOString() }, 1, at);
assert.equal(stacked.start.getTime(), now + 10 * DAY, "renewal stacks on remaining Oba");
const lapsed = serverOba.obaWindow({ obaUntil: new Date(now - DAY).toISOString() }, 1, at);
assert.equal(lapsed.start.getTime(), now);

{
  const sets = [];
  const tx = { set: (ref, data, opts) => sets.push({ path: ref.path, data, opts }) };
  const db = { collection: (c) => ({ doc: (id) => ({ path: `${c}/${id}` }) }) };
  const longPlatinum = new Date(now + 400 * DAY).toISOString();
  const patch = serverOba.grantObaInTx(tx, db, "u1", { displayName: "Ada", platinumUntil: longPlatinum }, "oba_monthly", w1);
  assert.equal(patch.isPlatinum, true);
  assert.equal(patch.obaUntil, w1.end.toISOString());
  assert.equal(patch.platinumUntil, longPlatinum, "never shortens a longer Platinum");
  const patch2 = serverOba.grantObaInTx(tx, db, "u1", {}, "oba_monthly", w1);
  assert.equal(patch2.platinumUntil, w1.end.toISOString(), "Oba includes Platinum");
  assert.equal(sets[0].path, "flair/u1");
  assert.equal(sets[0].data.until, w1.end.toISOString());
  assert.equal(JSON.stringify(sets[0].opts), JSON.stringify({ merge: true }), "keeps the member's chosen effects on renewal");
}

/* ------------------------------------------------- credits and the cap */
const pc = loadTs("lib/server/platinumCredits.ts", { "./firebaseAdmin": { HttpError: Error, adminDb: () => null }, "firebase-admin/firestore": { FieldValue } });
assert.equal(pc.monthlyAllowance({ obaUntil: new Date(Date.now() + DAY).toISOString() }), oba.OBA_MONTHLY_CREDITS);
assert.equal(pc.monthlyAllowance({ isPlatinum: true }), config.PLATINUM_MONTHLY_CREDITS);
assert.equal(pc.readCredits(undefined, 1000).allowance, 1000);
assert.equal(pc.readCredits({ allowance: 300, used: 120 }, 1000).allowance, 1000, "upgrading mid-month lifts the allowance");
assert.equal(pc.readCredits({ allowance: 1000, used: 5 }, 300).allowance, 1000, "never lowered mid-month");
assert.equal(pc.memberPoolKobo(1_000_000), Math.floor(1_000_000 * config.CREATOR_SHARE_BPS.platinum / 10000));
assert.equal(pc.memberPoolKobo(-5), 0);
const unlock = read("app/api/chapters/unlock/route.ts");
assert.match(unlock, /undefined, monthlyAllowance\(reader\)\)/);
assert.match(unlock, /memberPoolKobo\(memberNet\) - credits\.paidKobo/, "earnings capped by the member's own pool");

/* --------------------------------------------------- the real routes */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
function harness(initial) {
  const fake = createFakeFirestore(initial);
  const firebaseAdmin = { HttpError, adminDb: () => fake.db };
  const mocks = {
    "firebase-admin/firestore": { FieldValue },
    "firebase-admin/auth": { getAuth: () => ({ verifyIdToken: async (token) => ({ uid: token }) }) },
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "./firebaseAdmin": firebaseAdmin,
  };
  const globals = { process: { env: {} }, Response, Request };
  const coins = loadTs("app/api/entitlements/coins/route.ts", mocks, globals);
  const flair = loadTs("app/api/oba/flair/route.ts", mocks, globals);
  const post = (route, url, body, auth) => route.POST(new Request(`https://t.local${url}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(body),
  }));
  return {
    fake,
    buy: (uid, tier) => post(coins, "/api/entitlements/coins", { idToken: uid, item: "platinum", tier }),
    pick: (uid, body) => post(flair, "/api/oba/flair", body, uid),
  };
}

(async () => {
  const price = catalog.OBA_COIN_PRICES.oba_monthly;
  const h = harness({
    "users/rich": { displayName: "Rich", coins: price + 10, paidCoins: price + 10, bonusCoins: 0 },
    "coinWalletControls/rich": { pricedPaidCoins: price + 10, paidCoinCostBasisNGN: (price + 10) * 4, paidCoinNetBasisNGN: (price + 10) * 3.6 },
    "users/poor": { displayName: "Poor", coins: 5, paidCoins: 5, bonusCoins: 0 },
    "users/plat": { displayName: "Plat", isPlatinum: true, platinumUntil: new Date(Date.now() + 20 * DAY).toISOString() },
  });

  // Flair is for Oba only.
  let res = await h.pick("plat", { name: "fire" });
  assert.equal(res.status, 403);
  res = await h.pick("rich", { name: "fire" });
  assert.equal(res.status, 403, "not Oba yet");
  res = await h.pick(null, { name: "fire" });
  assert.equal(res.status, 401);

  // Not enough coins: refused, nothing granted.
  res = await h.buy("poor", "oba_monthly");
  assert.notEqual(res.status, 200);
  assert.equal(h.fake.get("users/poor").obaUntil, undefined);
  assert.equal(h.fake.get("flair/poor"), undefined);

  // Buying Oba with coins.
  res = await h.buy("rich", "oba_monthly");
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const rich = h.fake.get("users/rich");
  assert.equal(rich.isPlatinum, true);
  assert.equal(rich.platinumTier, "oba_monthly");
  assert.ok(Date.parse(rich.obaUntil) > Date.now() + 27 * DAY);
  assert.equal(rich.platinumUntil, rich.obaUntil);
  assert.equal(rich.paidCoins, 10, "spent exactly the Oba price");
  assert.equal(h.fake.get("flair/rich").until, rich.obaUntil, "flair switched on");
  const slices = h.fake.paths("platinumRevenue/");
  assert.ok(slices.length >= 1, "Oba revenue funds the creator pool (spread across the months it covers)");
  assert.equal(h.fake.get(slices[0]).tier, "oba_monthly");

  // Picking flair: validated, `until` always from the profile.
  res = await h.pick("rich", { name: "rainbow" });
  assert.equal(res.status, 400);
  res = await h.pick("rich", { name: "aurora", aura: "petals", until: "2999-01-01T00:00:00.000Z" });
  assert.equal(res.status, 200);
  let f = h.fake.get("flair/rich");
  assert.equal(f.until, rich.obaUntil, "a requested expiry is ignored");
  assert.equal(f.name, "aurora");
  assert.equal(f.aura, "petals");
  assert.equal(f.entrance, oba.DEFAULT_FLAIR.entrance, "unchosen effects take the defaults");
  res = await h.pick("rich", { entrance: "dragon" });
  f = h.fake.get("flair/rich");
  assert.equal(f.name, "aurora", "earlier choices kept");
  assert.equal(f.entrance, "dragon");

  // Rules: obaUntil and flair are server-only.
  const rules = read("firestore.rules");
  assert.match(rules, /p\.get\('obaUntil', null\) == null/);
  assert.match(rules, /next\.get\('obaUntil', null\) == prev\.get\('obaUntil', null\)/);
  assert.match(rules, /request\.resource\.data\.get\('obaUntil', null\) == resource\.data\.get\('obaUntil', null\)/);
  assert.match(rules, /match \/flair\/\{uid\} \{\s*allow read: if true;\s*allow write: if false;/);
  // The flair route starts Firebase Admin before verifying the token (a cold instance used to
  // report every save as "Sign in again.").
  const flairSrc = read("app/api/oba/flair/route.ts");
  assert.ok(flairSrc.indexOf("adminDb()") < flairSrc.indexOf("verifyIdToken"), "adminDb() runs before verifyIdToken");
  // Paystack settles Oba through the same grant.
  assert.match(read("lib/server/settlePaystackCharge.ts"), /grantObaInTx/);
  // Oba includes Platinum, and nobody is shown as both.
  const t0 = Date.parse("2026-12-08T00:00:00Z");
  const obaOnly = { isPlatinum: false, obaUntil: "9999-12-31T23:59:59.999Z" };
  assert.equal(oba.membershipOf(obaOnly, t0), "oba");
  assert.equal(oba.membershipOf({ isPlatinum: true, obaUntil: "9999-12-31T23:59:59.999Z" }, t0), "oba");
  assert.equal(oba.membershipOf({ isPlatinum: true, obaUntil: "2020-01-01T00:00:00Z" }, t0), "platinum");
  assert.equal(oba.membershipOf({ obaUntil: "2020-01-01T00:00:00Z" }, t0), null);
  assert.equal(oba.hasPlatinumPerks(obaOnly, t0), true);
  const lifted = oba.withObaPlatinum({ ...obaOnly, platinumUntil: "2026-01-01T00:00:00Z" }, t0);
  assert.equal(lifted.isPlatinum, true);
  assert.equal(lifted.platinumUntil, obaOnly.obaUntil);
  const lapsed = { isPlatinum: false, obaUntil: "2020-01-01T00:00:00Z" };
  assert.equal(oba.withObaPlatinum(lapsed, t0), lapsed, "a lapsed Oba gets nothing");
  const early = loadTs("lib/earlyAccess.ts");
  assert.equal(early.platinumActiveNow({ ...obaOnly }, t0), true, "server Platinum checks let Oba through");
  // Coins can't buy Platinum on top of an active Oba.
  assert.match(read("app/api/entitlements/coins/route.ts"), /ALREADY_OBA/);
  assert.match(read("hooks/useAuth.ts"), /withObaPlatinum/);
  assert.match(read("firestore.rules"), /function platinumPerks/);
  console.log("oba: ok");
})().catch((e) => { console.error(e); process.exit(1); });

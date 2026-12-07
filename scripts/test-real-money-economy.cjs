"use strict";
/**
 * Real-money economy: every coin is bought through Paystack, nothing mints free coins, and every
 * coin spent on a creator's product pays that creator from the naira behind it. Runs the real
 * store, streak and referral routes against the in-memory Firestore.
 */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function harness(initial) {
  const fake = createFakeFirestore(initial);
  const firebaseAdmin = {
    HttpError,
    adminDb: () => fake.db,
    async authenticate(request) {
      const uid = request.headers.get("x-test-uid");
      if (!uid) throw new HttpError(401, "Please sign in again.");
      return { uid, profile: fake.get(`users/${uid}`) ?? {}, isSuperAdmin: false, isAccountant: false };
    },
    async handle(fn) {
      try { return await fn(); } catch (e) {
        if (e instanceof HttpError) return Response.json({ success: false, message: e.message }, { status: e.status });
        throw e;
      }
    },
  };
  const mocks = {
    "firebase-admin/firestore": { FieldValue },
    "firebase-admin/auth": { getAuth: () => ({ getUser: async () => ({ metadata: { creationTime: new Date().toUTCString() } }) }) },
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "./firebaseAdmin": firebaseAdmin,
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
  };
  const load = (file) => loadTs(file, mocks, { process: { env: {} }, Response, Request });
  return { fake, store: load("app/api/coins/store/route.ts"), daily: load("app/api/coins/daily/route.ts"), referral: load("app/api/apply-referral/route.ts") };
}
const post = (uid, body) => new Request("https://test.local/api", { method: "POST", headers: { "x-test-uid": uid, "Content-Type": "application/json" }, body: JSON.stringify(body) });

(async () => {
  // 100 coins bought at ₦4.375 each (₦437.50 verified cost basis).
  const h = harness({
    "users/buyer": { displayName: "Buyer", coins: 100, paidCoins: 100, bonusCoins: 0, streakDays: [] },
    "coinWalletControls/buyer": { pricedPaidCoins: 100, paidCoinCostBasisNGN: 437.5 },
    "users/artist": { displayName: "Artist", isCreator: true, coins: 0, paidCoins: 0, bonusCoins: 0, referralCode: "ARTIST" },
    "referralCodes/ARTIST": { uid: "artist" },
    "users/newbie": { displayName: "New", coins: 0, paidCoins: 0, bonusCoins: 0 },
    "stickerPacks/artist-pack": { name: "Lagos Faces", price: 20, status: "approved", creatorUid: "artist", isOfficial: false, downloads: 0 },
    "stickerPacks/official": { name: "ÍléOtaku Classics", price: 10, isOfficial: true, downloads: 0 },
  });

  // A creator's sticker pack: 20 coins × ₦4.375 = ₦87.50 paid, of which about ₦80.08 was kept after
  // VAT and the fee (estimated for these older coins) → 70% = 5605 kobo, pending for 30 days.
  const sale = await h.store.POST(post("buyer", { item: "sticker_pack", packId: "artist-pack" }));
  assert.equal(sale.status, 200, await sale.clone().text());
  assert.equal(h.fake.get("users/buyer").paidCoins, 80);
  assert.equal(h.fake.get("creatorBalances/artist").pendingKobo, 5605);
  assert.equal(h.fake.get("creatorBalances/artist").availableKobo ?? 0, 0);
  const [entry] = h.fake.paths("creatorBalances/artist/ledgerEntries/").map((p) => h.fake.get(p));
  assert.equal(entry.type, "sticker_sale");
  assert.equal(h.fake.get("users/artist").coins, 0, "sellers earn money, never free coins");

  // Official pack and cover styles are platform revenue — paid with Purchased Coins, no creator entry.
  assert.equal((await h.store.POST(post("buyer", { item: "sticker_pack", packId: "official" }))).status, 200);
  assert.equal((await h.store.POST(post("buyer", { item: "cover_style", styleId: "sakura" }))).status, 200);
  assert.equal(h.fake.get("users/buyer").paidCoins, 35);
  assert.equal(h.fake.paths("creatorBalances/artist/ledgerEntries/").length, 1);
  // Not enough coins → refused, nothing changes.
  assert.equal((await h.store.POST(post("buyer", { item: "cover_style", styleId: "aurora" }))).status, 402);
  assert.equal(h.fake.get("users/buyer").paidCoins, 35);
  // Legacy promotional balances can't buy anything.
  h.fake.put("users/promo", { displayName: "Promo", coins: 500, paidCoins: 0, bonusCoins: 500 });
  assert.equal((await h.store.POST(post("promo", { item: "cover_style", styleId: "sakura" }))).status, 402, "free coins buy nothing");

  // Streaks count reading but never mint coins; the roulette is gone.
  h.fake.put(`users/buyer/chapterReceipts/r1`, { deliveredAt: new Date().toISOString() });
  const streak = await (await h.daily.POST(post("buyer", { action: "streak" }))).json();
  assert.equal(streak.streakCount, 1);
  assert.equal(h.fake.get("users/buyer").coins, 35, "streaks mint nothing");
  assert.equal((await h.daily.POST(post("buyer", { action: "roulette" }))).status, 410);

  // Referrals are recorded, never paid in coins.
  const ref = await (await h.referral.POST(post("newbie", { referralCode: "ARTIST" }))).json();
  assert.equal(ref.recorded, true);
  assert.equal(h.fake.get("users/newbie").referredBy, "artist");
  assert.equal(h.fake.get("users/newbie").coins, 0);
  assert.equal(h.fake.get("users/artist").coins, 0);
  assert.equal(h.fake.get("users/artist").referralCount, 1);

  // Every coin movement in the system is traceable to naira: no transaction credits coins.
  const credits = h.fake.paths("users/").filter((p) => p.includes("/transactions/")).map((p) => h.fake.get(p)).filter((t) => t.amount > 0);
  assert.deepEqual(credits, [], "no ledger row credits coins outside Paystack settlement");

  const { planWallet } = require("./retire-phantom-coins.cjs");
  assert.deepEqual(planWallet({ coins: 120, paidCoins: 100, bonusCoins: 20 }).after, { coins: 100, paidCoins: 100, bonusCoins: 0 });
  assert.equal(planWallet({ coins: 40 }).retired, 40, "untraceable legacy balances are retired");
  assert.equal(planWallet({ coins: 100, paidCoins: 100, bonusCoins: 0 }), null, "purchased coins are never touched");

  console.log("Real-money economy: creator sticker sales pay real earnings, cosmetics need Purchased Coins, streaks/referrals mint nothing, roulette removed, Phantom retirement planner.");
})().catch((e) => { console.error(e); process.exitCode = 1; });

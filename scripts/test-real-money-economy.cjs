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

  // Sticker packs are free for now (STICKERS_FREE): priced packs are added without spending coins,
  // nobody earns from them, and the pack is in the buyer's collection.
  const sale = await h.store.POST(post("buyer", { item: "sticker_pack", packId: "artist-pack" }));
  assert.equal(sale.status, 200, await sale.clone().text());
  assert.equal((await sale.json()).free, true);
  assert.equal(h.fake.get("users/buyer").paidCoins, 100, "free stickers spend no coins");
  assert.ok(h.fake.get("users/buyer/stickerPacks/artist-pack"), "the pack is added");
  assert.equal(h.fake.paths("creatorBalances/artist/ledgerEntries/").length, 0, "no sale, no earning");
  assert.equal(h.fake.get("users/artist").coins, 0, "sellers never get free coins");
  assert.equal(h.fake.get("stickerPacks/artist-pack").downloads, 1);
  // Adding it again is a no-op.
  assert.equal((await (await h.store.POST(post("buyer", { item: "sticker_pack", packId: "artist-pack" }))).json()).alreadyOwned, true);

  // Official packs are free too; cover styles are still platform revenue paid with Purchased Coins.
  assert.equal((await h.store.POST(post("buyer", { item: "sticker_pack", packId: "official" }))).status, 200);
  assert.equal(h.fake.get("users/buyer").paidCoins, 100);
  assert.equal((await h.store.POST(post("buyer", { item: "cover_style", styleId: "sakura" }))).status, 200);
  assert.equal(h.fake.get("users/buyer").paidCoins, 65);
  // Not enough coins → refused, nothing changes.
  h.fake.put("users/short", { displayName: "Short", coins: 5, paidCoins: 5, bonusCoins: 0 });
  assert.equal((await h.store.POST(post("short", { item: "cover_style", styleId: "aurora" }))).status, 402);
  assert.equal(h.fake.get("users/short").paidCoins, 5);
  // Legacy promotional balances can't buy anything.
  h.fake.put("users/promo", { displayName: "Promo", coins: 500, paidCoins: 0, bonusCoins: 500 });
  assert.equal((await h.store.POST(post("promo", { item: "cover_style", styleId: "sakura" }))).status, 402, "free coins buy nothing");

  // Streaks count reading but never mint coins; the roulette is gone.
  h.fake.put(`users/buyer/chapterReceipts/r1`, { deliveredAt: new Date().toISOString() });
  const streak = await (await h.daily.POST(post("buyer", { action: "streak" }))).json();
  assert.equal(streak.streakCount, 1);
  assert.equal(h.fake.get("users/buyer").coins, 65, "streaks mint nothing");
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

  console.log("Real-money economy: sticker packs are free (no coins, no earnings), cosmetics need Purchased Coins, streaks/referrals mint nothing, roulette removed, Phantom retirement planner.");
})().catch((e) => { console.error(e); process.exitCode = 1; });

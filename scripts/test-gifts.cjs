"use strict";
// Gifts: the catalogue (₦2,000 → ₦1,000,000 in coins), the platform's 20% cut taken from the
// coins' net value, who can be gifted (monetised creators only), and the REAL send route run
// against an in-memory Firestore: coins spent once (retries never double-charge), ledger entry,
// gift comment / DM message written server-side, stats and supporters, and every refusal.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const gifts = loadTs("lib/gifts.ts");
const catalog = loadTs("lib/catalog.ts");
const config = loadTs("lib/earningsConfig.ts");

/* ---------------------------------------------------------------- catalogue */
const coinsAt4 = (naira) => naira / 4;
assert.equal(gifts.GIFTS[0].coins, coinsAt4(2_000), "cheapest gift ≈ ₦2,000");
assert.equal(gifts.GIFTS.at(-1).coins, coinsAt4(1_000_000), "top gift ≈ ₦1,000,000");
for (let i = 1; i < gifts.GIFTS.length; i++) assert.ok(gifts.GIFTS[i].coins > gifts.GIFTS[i - 1].coins, "ladder ascends");
assert.equal(new Set(gifts.GIFTS.map((g) => g.id)).size, gifts.GIFTS.length, "unique ids");
for (const g of gifts.GIFTS) assert.match(g.id, /^[a-z]+$/);
assert.equal(gifts.giftById("throne").name, "Oba's Throne");
assert.equal(gifts.giftById("nope"), null);
assert.equal(gifts.maxQuantity(gifts.giftById("kola")), 99, "small gifts combo");
assert.equal(gifts.maxQuantity(gifts.giftById("dragon")), 1, "big gifts don't");
assert.equal(gifts.gifterLevel(0).level, 0);
assert.equal(gifts.gifterLevel(500).level, 1);
assert.equal(gifts.gifterLevel(1_000_000).title, "Oba");
assert.equal(gifts.gifterLevel(1_000_000).next, null);
// Packs: every gift is reachable with one gifting pack, and none undercuts the best coin rate.
const giftingPacks = catalog.COIN_PACKS.filter((p) => p.gifting);
assert.ok(giftingPacks.some((p) => p.coins >= gifts.GIFTS.at(-1).coins), "the top gift fits in one pack");
for (const p of catalog.COIN_PACKS) assert.ok(p.priceNGN / p.coins >= catalog.BEST_COIN_COST_NGN - 1e-9);
assert.equal(catalog.PLATINUM_COIN_PRICES.monthly, 510, "gifting packs don't move coin-parity prices");
// The cut: creators keep 80% of the net value of gift coins.
assert.equal(config.CREATOR_SHARE_BPS.gift, 8000);

/* ---------------------------------------------------------------- the route */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const NotificationType = { COINS_RECEIVED: "coins_received" };
const DAY = 86_400_000;
const old = new Date(Date.now() - 60 * DAY).toISOString();
const fresh = new Date(Date.now() - 2 * DAY).toISOString();

function harness(initial) {
  const fake = createFakeFirestore(initial);
  const firebaseAdmin = { HttpError, adminDb: () => fake.db };
  const mocks = {
    "firebase-admin/firestore": { FieldValue },
    "firebase-admin/auth": { getAuth: () => ({ verifyIdToken: async (token) => ({ uid: token }) }) },
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "./firebaseAdmin": firebaseAdmin,
    "@/types": { NotificationType },
  };
  const route = loadTs("app/api/gifts/send/route.ts", mocks, { process: { env: {} }, Response, Request });
  return { fake, send: (uid, body) => route.POST(new Request("https://t.local/api/gifts/send", {
    method: "POST", headers: { Authorization: `Bearer ${uid}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  })) };
}

// 10,000 Purchased Coins bought for ₦43,750; ₦40,000 kept after VAT and the Paystack fee.
const fan = { displayName: "Fan", coins: 10_000, paidCoins: 10_000, bonusCoins: 0, createdAt: old };
const fanControl = { pricedPaidCoins: 10_000, paidCoinCostBasisNGN: 43_750, paidCoinNetBasisNGN: 40_000 };
const creator = { displayName: "Ada", isCreator: true, isVerified: true, verifiedType: "creator", coins: 0, createdAt: old };

(async () => {
  const h = harness({
    "users/fan": fan, "coinWalletControls/fan": fanControl,
    "users/ada": creator, "creatorMonetization/ada": { status: "active" },
    "users/newbie": { ...creator, displayName: "Newbie", monetized: true },
    "users/kid": { displayName: "Kid", coins: 100_000, paidCoins: 100_000, bonusCoins: 0, createdAt: fresh },
    "coinWalletControls/kid": { pricedPaidCoins: 100_000, paidCoinCostBasisNGN: 437_500, paidCoinNetBasisNGN: 400_000 },
    "creatorFeed/p1": { uid: "ada", commentCount: 0 },
    "creatorFeed/p2": { uid: "someone-else" },
    "conversations/c1": { participants: ["fan", "ada"], unreadCounts: {} },
    "conversations/c2": { participants: ["kid", "ada"], unreadCounts: {} },
    "publishedSeries/w1": { authorId: "ada" },
  });
  const ok = async (res) => { const j = await res.json(); assert.equal(res.status, 200, JSON.stringify(j)); return j; };
  const fail = async (res, status, re) => { const j = await res.json(); assert.equal(res.status, status, JSON.stringify(j)); if (re) assert.match(j.message, re); return j; };

  // Feed comment gift: 5 × Sakura? No: combos are for small gifts; 4 × Kola Nut = 2,000 coins.
  await ok(await h.send("fan", { toUid: "ada", giftId: "kola", quantity: 4, clientId: "abcdefgh1", context: { type: "post", postId: "p1" }, note: "  for chapter   12  " }));
  let me = h.fake.get("users/fan");
  assert.equal(me.coins, 8_000, "2,000 coins spent");
  const entries = h.fake.paths("creatorBalances/ada/ledgerEntries/").map((p) => h.fake.get(p));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].type, "gift");
  // 2,000 of 10,000 coins → ₦8,000 net → 80% = ₦6,400.
  assert.equal(entries[0].amountKobo, 640_000);
  const comment = h.fake.get("creatorFeed/p1/comments/gift_abcdefgh1");
  assert.equal(comment.uid, "fan");
  assert.equal(comment.gift.id, "kola");
  assert.equal(comment.gift.quantity, 4);
  assert.equal(comment.gift.note, "for chapter 12");
  assert.equal(comment.gift.gifterLevel, 1);
  assert.equal(h.fake.get("creatorFeed/p1").giftCoins, 2_000);
  assert.equal(h.fake.get("creatorFeed/p1").commentCount, 1);
  assert.equal(h.fake.get("giftStats/ada").receivedCoins, 2_000);
  assert.equal(h.fake.get("giftStats/ada").byGift.kola, 4);
  assert.equal(h.fake.get("giftStats/fan").sentCoins, 2_000);
  assert.equal(h.fake.get("giftStats/ada/supporters/fan").coins, 2_000);

  // A retry with the same clientId is a no-op.
  const dup = await ok(await h.send("fan", { toUid: "ada", giftId: "kola", quantity: 4, clientId: "abcdefgh1", context: { type: "post", postId: "p1" } }));
  assert.equal(dup.duplicate, true);
  assert.equal(h.fake.get("users/fan").coins, 8_000, "never charged twice");

  // DM gift: message written by the server, preview and unread updated.
  await ok(await h.send("fan", { toUid: "ada", giftId: "sakura", quantity: 1, clientId: "abcdefgh2", context: { type: "dm", conversationId: "c1" } }));
  assert.equal(h.fake.get("conversations/c1/messages/gift_abcdefgh2").gift.id, "sakura");
  assert.equal(h.fake.get("conversations/c1").unreadCounts.ada, 1);
  assert.match(h.fake.get("conversations/c1").lastMessage, /Sakura Storm/);

  // Secret admirer on a profile: the public supporters doc id and contents don't reveal the uid.
  await ok(await h.send("fan", { toUid: "ada", giftId: "kola", quantity: 1, clientId: "abcdefgh3", context: { type: "profile" }, anonymous: true }));
  const anon = h.fake.paths("giftStats/ada/supporters/").filter((p) => p.includes("anon-"));
  assert.equal(anon.length, 1);
  assert.equal(anon[0].includes("fan"), false);
  assert.equal(h.fake.get(anon[0]).uid, null);
  assert.equal(h.fake.get(anon[0]).photoURL, null);

  // Work gift: must be the recipient's own work.
  await ok(await h.send("fan", { toUid: "ada", giftId: "kola", quantity: 1, clientId: "abcdefgh4", context: { type: "work", workId: "w1" } }));
  await fail(await h.send("fan", { toUid: "newbie", giftId: "kola", quantity: 1, clientId: "abcdefgh5", context: { type: "work", workId: "w1" } }), 403);

  // Refusals, each leaving the wallet untouched.
  const before = h.fake.get("users/fan").coins;
  await fail(await h.send("fan", { toUid: "newbie", giftId: "kola", quantity: 1, clientId: "refuse001", context: { type: "profile" } }), 403, /monetisation/);
  await fail(await h.send("fan", { toUid: "fan", giftId: "kola", quantity: 1, clientId: "refuse002", context: { type: "profile" } }), 400);
  await fail(await h.send("fan", { toUid: "ada", giftId: "kola", quantity: 100, clientId: "refuse003", context: { type: "profile" } }), 400);
  await fail(await h.send("fan", { toUid: "ada", giftId: "dragon", quantity: 2, clientId: "refuse004", context: { type: "profile" } }), 400, /Invalid/);
  await fail(await h.send("fan", { toUid: "ada", giftId: "free-money", quantity: 1, clientId: "refuse005", context: { type: "profile" } }), 400);
  await fail(await h.send("fan", { toUid: "ada", giftId: "throne", quantity: 1, clientId: "refuse006", context: { type: "profile" } }), 402, /Not enough/);
  await fail(await h.send("fan", { toUid: "ada", giftId: "kola", quantity: 1, clientId: "refuse007", context: { type: "post", postId: "p2" } }), 404, /post/);
  await fail(await h.send("fan", { toUid: "ada", giftId: "kola", quantity: 1, clientId: "refuse008", context: { type: "dm", conversationId: "c2" } }), 403, /chat/);
  // A brand-new account can't send a ₦100,000+ gift yet (stolen-card cash-outs).
  await fail(await h.send("kid", { toUid: "ada", giftId: "masquerade", quantity: 1, clientId: "refuse009", context: { type: "profile" } }), 403, /days old/);
  // Blocked.
  h.fake.put("users/ada/blocked/fan", { targetUid: "fan" });
  await fail(await h.send("fan", { toUid: "ada", giftId: "kola", quantity: 1, clientId: "refuse010", context: { type: "profile" } }), 403);
  assert.equal(h.fake.get("users/fan").coins, before, "refusals spend nothing");

  // Ledger invariant holds.
  const b = h.fake.get("creatorBalances/ada");
  const sum = h.fake.paths("creatorBalances/ada/ledgerEntries/").map((p) => h.fake.get(p)).reduce((s, e) => s + e.amountKobo, 0);
  assert.equal(sum, (b.availableKobo ?? 0) + (b.reservedKobo ?? 0) + (b.pendingKobo ?? 0));
  assert.equal(b.pendingKobo, sum, "gift earnings are held like every other earning");

  /* ------------------------------------------------------------- wiring + rules */
  const rules = fs.readFileSync("firestore.rules", "utf8");
  assert.match(rules, /Gift comments are written only by \/api\/gifts\/send[\s\S]{0,80}!\('gift' in request\.resource\.data\)/);
  assert.match(rules, /Gift messages are written only by \/api\/gifts\/send[\s\S]{0,80}!\('gift' in request\.resource\.data\)/);
  assert.match(rules, /hasAny\(\["media", "gift"\]\)/, "a commenter can't add a gift to their comment later");
  assert.match(rules, /match \/giftStats\/\{uid\} \{\s*allow read: if true;\s*allow write: if false;/);
  assert.match(rules, /"searchedFor", "tipCount", "giftCoins"[,\]]/, "post gift totals are server-owned");
  const ledgerMath = fs.readFileSync("lib/server/ledgerMath.ts", "utf8");
  assert.match(ledgerMath, /EARNING_TYPES[^\n]*"gift"/);
  for (const f of ["components/feed/TikTokFeedItem.tsx", "components/feed/FeedCommentSheet.tsx", "components/messages/MessagesClient.tsx", "app/profile/[uid]/page.tsx", "app/creator/[handle]/page.tsx"]) {
    assert.match(fs.readFileSync(f, "utf8"), /Gift(Sheet|Button|Wall)/, `${f} offers gifts`);
  }

  console.log("Gifts: ₦2k–₦1M ladder in coins, 80/20 split of net value, monetised recipients only, idempotent server-written sends, every refusal spends nothing.");
})().catch((e) => { console.error(e); process.exit(1); });

"use strict";
/**
 * Behaviour tests for the creator ledger, Platinum pool and payout engine. These execute the REAL
 * route handlers and server modules against an in-memory Firestore (scripts/fake-firestore.cjs)
 * and a scripted Paystack, then check money invariants after every scenario:
 *   Σ ledgerEntries.amountKobo == availableKobo + reservedKobo + pendingKobo   (for every creator)
 */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const env = {};
const NotificationType = { EARNINGS_MILESTONE: "earnings_milestone", COINS_RECEIVED: "coins_received" };

/* ------------------------------------------------------------------ pure maths */

const math = loadTs("lib/server/ledgerMath.ts");
const config = loadTs("lib/earningsConfig.ts");

function pureTests() {
  // Floors: the platform never owes more than it received.
  assert.equal(math.shareOfKobo(4375, 7000), 3062);
  assert.equal(math.shareOfKobo(8750, 8500), 7437);
  assert.equal(math.shareOfKobo(0, 7000), 0);
  assert.throws(() => math.shareOfKobo(1.5, 7000), /INVALID_KOBO/);
  assert.equal(math.ngnToKobo(43.75), 4375);
  assert.equal(math.ngnToKobo(-1), 0);

  // Largest-remainder allocation is exact and deterministic.
  const split = math.allocateByWeights(100, new Map([["a", 1], ["b", 1], ["c", 1]]));
  assert.deepEqual([...split.entries()], [["a", 34], ["b", 33], ["c", 33]]);
  for (let trial = 0; trial < 200; trial++) {
    const total = Math.floor(Math.random() * 10_000_000);
    const weights = new Map(Array.from({ length: 1 + (trial % 9) }, (_, i) => [`k${i}`, Math.random() * 50]));
    const out = math.allocateByWeights(total, weights);
    assert.equal([...out.values()].reduce((s, v) => s + v, 0), total, "allocation must sum to its input");
  }
  assert.equal(math.allocateByWeights(500, new Map([["a", 0]])).size, 0);

  // Calendar maths: no JavaScript setMonth overflow.
  assert.equal(math.addMonthsClamped(new Date("2026-01-31T10:00:00Z"), 1).toISOString(), "2026-02-28T10:00:00.000Z");
  assert.equal(math.addMonthsClamped(new Date("2028-01-31T00:00:00Z"), 1).toISOString(), "2028-02-29T00:00:00.000Z");
  assert.equal(math.addMonthsClamped(new Date("2026-11-30T00:00:00Z"), 3).toISOString(), "2027-02-28T00:00:00.000Z");

  // Revenue recognition: an annual plan funds every month it covers, exactly.
  const start = Date.parse("2026-01-15T00:00:00Z");
  const annual = math.allocateAcrossMonths(start, math.addMonthsClamped(new Date(start), 12).getTime(), 2_000_000);
  assert.equal(annual.length, 13);
  assert.equal(annual[0].period, "2026-01");
  assert.equal(annual.at(-1).period, "2027-01");
  assert.equal(annual.reduce((s, x) => s + x.amountKobo, 0), 2_000_000);
  assert.ok(annual.slice(1, -1).every((x) => x.amountKobo > 150_000 && x.amountKobo < 180_000), "full months get ~1/12 each");

  // User-centric Platinum: a reader's money only follows that reader's reads.
  const result = math.distributeUserCentric(
    new Map([["fraudster", 200_000], ["honest", 200_000], ["idle", 200_000]]),
    new Map([
      ["fraudster", new Map([["accomplice", 1000]])],
      ["honest", new Map([["accomplice", 1], ["real-creator", 1]])],
    ]),
    6000,
  );
  assert.equal(result.creatorTotals.get("accomplice"), 120_000 + 60_000, "1000 fake reads can only move the fraudster's own fee");
  assert.equal(result.creatorTotals.get("real-creator"), 60_000);
  assert.equal(result.unallocatedKobo, 120_000, "a subscriber who reads nothing funds nobody");
  assert.equal(result.recognisedKobo, 600_000);

  // Ledger effects keep Σ entries == available + reserved for any sequence.
  let sum = 0, available = 0, reserved = 0;
  const step = (type, amount) => {
    const d = math.balanceDeltas(type, amount);
    sum += amount; available += d.availableKobo; reserved += d.reservedKobo;
    assert.equal(sum, available + reserved, `invariant after ${type}`);
  };
  step("chapter_unlock", 5000); step("tip", 7000); step("platinum_pool", 1000);
  available -= 13000; reserved += 13000; // reserve (no entry)
  step("payout", -13000); step("payout_returned", 13000); step("adjustment", -500); step("payout_direct", -100);
  assert.throws(() => math.balanceDeltas("payout", 100), /NEGATIVE/);
  assert.throws(() => math.balanceDeltas("tip", -1), /POSITIVE/);

  // Held earnings sit in pending until they mature; the invariant includes pending.
  {
    const d = math.balanceDeltas("chapter_unlock", 900, true);
    assert.equal(d.pendingKobo, 900);
    assert.equal(d.availableKobo, 0);
    assert.equal(d.lifetimeEarnedKobo, 900);
    const m = math.maturityDeltas(900);
    assert.equal(m.availableKobo + m.pendingKobo, 0, "maturing moves money, never creates it");
    assert.equal(math.balanceDeltas("platinum_credit", 10, true).pendingKobo, 10);
  }

  // Creator shares come from what's kept after VAT (inside the price) and the Paystack fee.
  assert.equal(config.vatInKobo(10_750), 750, "7.5% VAT inside a VAT-inclusive price");
  assert.equal(config.estimatePaystackFeeKobo(200_000), 3_000, "₦2,000: 1.5%, no ₦100 under ₦2,500");
  assert.equal(config.estimatePaystackFeeKobo(250_000), 3_750 + 10_000, "₦2,500 and up: 1.5% + ₦100");
  assert.equal(config.estimatePaystackFeeKobo(50_000_000), 200_000, "capped at ₦2,000");
  assert.equal(config.netRevenueKobo(200_000), 200_000 - config.vatInKobo(200_000) - 3_000);
  assert.equal(config.netRevenueKobo(200_000, 0), 200_000 - config.vatInKobo(200_000), "customer paid the fee");
  assert.ok(config.netRevenueKobo(30_000) < 30_000 && config.netRevenueKobo(30_000) > 27_000);
  for (const gross of [30_000, 70_000, 150_000, 350_000, 2_000_000]) {
    // Every share is a share of money actually kept: the platform can't go negative on a sale.
    for (const bps of [7000, 8500, 6000]) assert.ok(math.shareOfKobo(config.netRevenueKobo(gross), bps) < config.netRevenueKobo(gross));
  }

  // The wallet's copy of the legacy net ratio matches the config.
  assert.match(require("node:fs").readFileSync("lib/server/coinWallet.ts", "utf8"), /const LEGACY_NET_RATIO = 1 - 750 \/ 10750 - 0\.015;/);
  assert.equal(config.VAT_BPS, 750);
  assert.equal(config.LEGACY_NET_RATIO, 1 - 750 / 10750 - 0.015);

  // Platinum credits: spending every credit can never pay creators more than the member's pool.
  for (const net of [0, 1, 183_000, 1_516_000, 9_999_999]) {
    const rate = math.perCreditKobo(net, 6000, config.PLATINUM_MONTHLY_CREDITS);
    assert.ok(rate * config.PLATINUM_MONTHLY_CREDITS <= math.shareOfKobo(net, 6000), `credit cap for net ${net}`);
  }
  // ₦2,000 monthly: a credit pays more than a best-value-pack coin does through a coin unlock.
  const monthlyRate = math.perCreditKobo(config.netRevenueKobo(200_000), 6000, config.PLATINUM_MONTHLY_CREDITS);
  const coinUnlockRate = math.shareOfKobo(config.netRevenueKobo(350_000), 7000) / 880;
  assert.ok(monthlyRate >= coinUnlockRate, `credit ${monthlyRate} vs coin ${coinUnlockRate}`);

  // Fees are platform-paid and tiered.
  assert.equal(config.paystackTransferFeeKobo(500_000), 1_000);
  assert.equal(config.paystackTransferFeeKobo(500_001), 2_500);
  assert.equal(config.paystackTransferFeeKobo(5_000_001), 5_000);
  assert.equal(config.formatKobo(-123456), "−₦1,234.56");
}

/* ------------------------------------------------------------------ integration harness */

function harness(initial) {
  // Payouts switched on by a Super Admin (lib/server/payoutSwitch.ts); tests flip it explicitly.
  const fake = createFakeFirestore({ "platformSettings/payouts": { enabled: true }, ...initial });
  const paystackCalls = [];
  let paystackHandler = async () => { throw new HttpError(502, "unscripted Paystack call"); };
  const firebaseAdmin = {
    HttpError,
    adminDb: () => fake.db,
    async authenticate(request) {
      const uid = request.headers.get("x-test-uid");
      if (!uid) throw new HttpError(401, "Please sign in again.");
      const profile = fake.get(`users/${uid}`) ?? {};
      return { uid, profile, isSuperAdmin: profile.isAdmin === true && (profile.adminType ?? "super") === "super", isAccountant: profile.adminType === "accountant" };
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
    "firebase-admin/auth": { getAuth: () => ({ verifyIdToken: async (token) => ({ uid: token }) }) },
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "./firebaseAdmin": firebaseAdmin,
    "@/types": { NotificationType },
    "./paystackServer": { paystack: async (path, init) => { paystackCalls.push({ path, body: init?.body ? JSON.parse(init.body) : undefined }); return paystackHandler(path, init); } },
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
  };
  const globals = { process: { env }, Response, Request };
  const load = (file) => loadTs(file, mocks, globals);
  return {
    fake, paystackCalls,
    setPaystack(fn) { paystackHandler = fn; },
    unlock: load("app/api/chapters/unlock/route.ts"),
    tip: load("app/api/tip-creator/route.ts"),
    ledger: load("lib/server/creatorLedger.ts"),
    pool: load("lib/server/platinumPool.ts"),
    runs: load("lib/server/payoutRuns.ts"),
    adjustments: load("lib/server/ledgerAdjustments.ts"),
    payoutSwitch: load("lib/server/payoutSwitch.ts"),
  };
}

const post = (uid, body) => new Request("https://test.local/api", { method: "POST", headers: { "x-test-uid": uid, "Content-Type": "application/json" }, body: JSON.stringify(body) });

function assertInvariant(fake, label) {
  for (const balancePath of fake.paths("creatorBalances/").filter((p) => p.split("/").length === 2)) {
    const b = fake.get(balancePath);
    const entries = fake.paths(balancePath + "/ledgerEntries/").map((p) => fake.get(p));
    const sum = entries.reduce((s, e) => s + e.amountKobo, 0);
    assert.equal(sum, (b.availableKobo ?? 0) + (b.reservedKobo ?? 0) + (b.pendingKobo ?? 0), `${label}: Σ entries == available + reserved + pending for ${balancePath}`);
    assert.ok(entries.every((e) => Number.isSafeInteger(e.amountKobo)), `${label}: integer kobo only`);
  }
}

const creatorProfile = (extra = {}) => ({ displayName: "Ada", isCreator: true, isVerified: true, verifiedType: "creator", coins: 0, paidCoins: 0, bonusCoins: 0, ...extra });
// 100 Purchased Coins bought for ₦437.50, of which ₦400 was kept after VAT and the Paystack fee.
const pricedReader = (extra = {}) => ({ displayName: "Reader", coins: 100, paidCoins: 100, bonusCoins: 0, ...extra });
const pricedControl = { pricedPaidCoins: 100, paidCoinCostBasisNGN: 437.5, paidCoinNetBasisNGN: 400 };
const DAY = 86_400_000;

/* ------------------------------------------------------------------ earnings at event time */

async function unlockAndTipTests() {
  const h = harness({
    "users/reader": pricedReader(),
    "coinWalletControls/reader": pricedControl,
    "users/creator": creatorProfile(),
    "creatorMonetization/creator": { status: "active" },
    "users/plainreader": { displayName: "Not a creator", coins: 0 },
    "publishedSeries/work1": { source: "creator", authorId: "creator", pricingMode: "fixed", fixedChapterPrice: 10, title: "Ìtàn" },
    "series/work1/chapters/ch6": { chapterNumber: 6, status: "published" },
    // A verified creator who hasn't qualified for monetisation: a stored price is never charged,
    // even a fixed book price, and they can't be tipped. A forged profile flag changes nothing.
    "users/newbie": creatorProfile({ displayName: "Newbie", monetized: true }),
    "publishedSeries/work2": { source: "creator", authorId: "newbie", pricingMode: "fixed", fixedChapterPrice: 10, title: "Two" },
    "series/work2/chapters/ch6": { chapterNumber: 6, status: "published" },
    "users/paused": creatorProfile({ displayName: "Paused" }),
    "creatorMonetization/paused": { status: "revoked" },
  });

  const freeRes = await (await h.unlock.POST(post("reader", { workId: "work2", chapterId: "ch6" }))).json();
  assert.equal(freeRes.free, true, "an unmonetised author's chapter is free: " + JSON.stringify(freeRes));
  assert.equal(h.fake.get("users/reader").paidCoins, 100, "nothing charged");
  assert.equal(h.fake.get("creatorBalances/newbie"), undefined, "nothing earned");
  for (const who of ["newbie", "paused"]) {
    const refused = await h.tip.POST(post("x", { idToken: "reader", toCreatorId: who, coins: 5 }));
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).message, /monetisation/);
  }
  assert.equal(h.fake.get("users/reader").paidCoins, 100, "refused tips move no coins");

  const res = await h.unlock.POST(post("reader", { workId: "work1", chapterId: "ch6" }));
  assert.equal(res.status, 200);
  const balance = h.fake.get("creatorBalances/creator");
  // 10 coins of a ₦400-net lot of 100 = ₦40 net → 4000 kobo × 70% = 2800 kobo, PENDING for 30 days.
  assert.equal(balance.pendingKobo, 2800);
  assert.equal(balance.availableKobo ?? 0, 0, "new earnings aren't payable until the hold ends");
  assert.equal(balance.lifetimeEarnedKobo, 2800);
  assert.deepEqual(balance.workEarnedKobo, { work1: 2800 }, "each work card shows what that work earned");
  const [entryPath] = h.fake.paths("creatorBalances/creator/ledgerEntries/");
  const entry = h.fake.get(entryPath);
  assert.equal(entry.type, "chapter_unlock");
  assert.equal(entry.period.length, 7);
  assert.ok(!JSON.stringify(entry).includes("reader"), "a creator's ledger entry never names the reader");
  const readerTx = h.fake.paths("users/reader/transactions/").map((p) => h.fake.get(p))[0];
  assert.equal(readerTx.creatorEarningKobo, 2800);
  assert.ok(entryPath && h.fake.get(entryPath).pending === true && typeof h.fake.get(entryPath).maturesAt === "string");
  assert.equal(readerTx.creatorLedgerEntryId, entryPath.split("/").pop());

  // Unlocking again is a no-op: no second charge, no second earning.
  const again = await (await h.unlock.POST(post("reader", { workId: "work1", chapterId: "ch6" }))).json();
  assert.equal(again.alreadyUnlocked, true);
  assert.equal(h.fake.get("creatorBalances/creator").pendingKobo, 2800);

  // Tip 20 Purchased Coins → ₦80 net → 8000 × 85% = 6800 kobo of CASH.
  const tipRes = await h.tip.POST(post("x", { idToken: "reader", toCreatorId: "creator", coins: 20 }));
  assert.equal(tipRes.status, 200, await tipRes.clone().text());
  assert.equal((await tipRes.json()).creatorEarningKobo, 6800);
  assert.equal(h.fake.get("creatorBalances/creator").pendingKobo, 2800 + 6800);
  assert.equal(h.fake.get("users/creator").paidCoins, 0, "tips are cash for the creator, never ALSO spendable Purchased Coins");
  assert.equal(h.fake.get("users/reader").paidCoins, 70);
  assert.deepEqual(h.fake.get("creatorBalances/creator").workEarnedKobo, { work1: 2800 }, "a profile tip belongs to no work");
  assert.equal(JSON.stringify(h.ledger.readWorkEarnings(h.fake.get("creatorBalances/creator"))), JSON.stringify({ work1: 2800 }));

  // Fractional, self and non-creator tips are refused without moving coins.
  assert.equal((await h.tip.POST(post("x", { idToken: "reader", toCreatorId: "creator", coins: 2.5 }))).status, 400);
  assert.equal((await h.tip.POST(post("x", { idToken: "creator", toCreatorId: "creator", coins: 5 }))).status, 400);
  assert.equal((await h.tip.POST(post("x", { idToken: "reader", toCreatorId: "plainreader", coins: 5 }))).status, 400);
  assert.equal(h.fake.get("users/reader").paidCoins, 70);

  // Legacy Purchased Coins without a verified cost basis can never create cash.
  h.fake.put("users/legacy", pricedReader({ displayName: "Legacy" }));
  const legacyTip = await (await h.tip.POST(post("x", { idToken: "legacy", toCreatorId: "creator", coins: 10 }))).json();
  assert.equal(legacyTip.creatorEarningKobo, 0, "coins without a verified price create no cash");
  assert.equal(h.fake.get("users/creator").bonusCoins, 0, "nobody is ever credited free coins");
  assert.equal(h.fake.get("users/creator").coins, 0);
  assert.equal(h.fake.get("creatorBalances/creator").pendingKobo, 2800 + 6800);

  // Coins bought before net values were recorded: VAT and a typical fee are assumed.
  h.fake.put("users/old", pricedReader({ displayName: "Old" }));
  h.fake.put("coinWalletControls/old", { pricedPaidCoins: 100, paidCoinCostBasisNGN: 437.5 });
  const oldTip = await (await h.tip.POST(post("x", { idToken: "old", toCreatorId: "creator", coins: 10 }))).json();
  const expectedOld = Math.floor(Math.round(437.5 * config.LEGACY_NET_RATIO * 100) / 100 * 10 / 100 * 100 * 0.85);
  assert.ok(Math.abs(oldTip.creatorEarningKobo - expectedOld) <= 1, `legacy coins earn on an estimated net (${oldTip.creatorEarningKobo} vs ${expectedOld})`);
  assert.ok(oldTip.creatorEarningKobo < Math.floor(4375 * 0.85), "never more than the gross share");
  const pendingNow = h.fake.get("creatorBalances/creator").pendingKobo;

  // The hold: nothing matures early; after 30 days everything moves to available exactly once.
  assert.equal(await h.ledger.matureCreatorEarnings(h.fake.db, { uid: "creator", nowMs: Date.now() + 29 * DAY }), 0);
  assert.equal(await h.ledger.matureCreatorEarnings(h.fake.db, { nowMs: Date.now() + 31 * DAY }), pendingNow);
  assert.equal(await h.ledger.matureCreatorEarnings(h.fake.db, { nowMs: Date.now() + 32 * DAY }), 0, "maturing twice moves nothing");
  assert.equal(h.fake.get("creatorBalances/creator").availableKobo, pendingNow);
  assert.equal(h.fake.get("creatorBalances/creator").pendingKobo, 0);

  assertInvariant(h.fake, "unlock/tip");
}

/* ------------------------------------------------------------------ Platinum */

async function platinumTests() {
  const future = new Date(Date.now() + 20 * DAY).toISOString();
  const period = config.periodKeyOf(new Date());
  const h = harness({
    "users/sub": { displayName: "Subscriber", isPlatinum: true, platinumUntil: future, coins: 0, paidCoins: 0, bonusCoins: 0 },
    "users/lapsed": { displayName: "Lapsed", isPlatinum: true, platinumUntil: "2020-01-01T00:00:00.000Z", coins: 0, paidCoins: 0, bonusCoins: 0 },
    "users/boss": { displayName: "Admin", isAdmin: true, isPlatinum: true, coins: 0, paidCoins: 0, bonusCoins: 0 },
    "users/creator": creatorProfile(),
    "creatorMonetization/creator": { status: "active" },
    "publishedSeries/w1": { source: "creator", authorId: "creator", pricingMode: "fixed", fixedChapterPrice: 10, title: "One" },
    "series/w1/chapters/c6": { chapterNumber: 6, status: "published" },
    "series/w1/chapters/c7": { chapterNumber: 7, status: "published" },
    "series/w1/chapters/c8": { chapterNumber: 8, status: "published" },
    // ₦2,000 monthly this month: ₦1,830 kept after VAT and the fee.
    [`platinumRevenue/ps_refA_${period}`]: { uid: "sub", source: "paystack", sourceRef: "refA", period, amountKobo: 200_000, netKobo: 183_000 },
  });
  const rate = Math.floor(Math.floor(183_000 * 6000 / 10000) / config.PLATINUM_MONTHLY_CREDITS); // 366 kobo

  const res = await (await h.unlock.POST(post("sub", { workId: "w1", chapterId: "c6", method: "credits" }))).json();
  assert.equal(res.success, true, JSON.stringify(res));
  assert.equal(res.creditsUsed, 10);
  assert.equal(res.creditsLeft, config.PLATINUM_MONTHLY_CREDITS - 10);
  assert.ok(h.fake.get("users/sub/unlocked/c6"), "a credit unlock is a permanent unlock");
  assert.equal(h.fake.get("creatorBalances/creator").pendingKobo, rate * 10, "creator paid per credit, held 30 days");
  const credits = h.fake.get(`platinumCredits/sub_${period}`);
  assert.equal(credits.used, 10);
  assert.equal(credits.paidKobo, rate * 10);

  // Without credits, Platinum no longer opens paid chapters for free.
  const coinsTry = await h.unlock.POST(post("sub", { workId: "w1", chapterId: "c7" }));
  assert.equal(coinsTry.status, 402, "a paying member without coins can't unlock by coins");
  // Running out: the allowance is a hard limit.
  h.fake.put(`platinumCredits/sub_${period}`, { ...credits, used: config.PLATINUM_MONTHLY_CREDITS - 5 });
  const out = await h.unlock.POST(post("sub", { workId: "w1", chapterId: "c7", method: "credits" }));
  assert.equal(out.status, 402);
  assert.match((await out.json()).message, /5 left/);
  // Lapsed members can't spend credits; complimentary (admin) Platinum reads free.
  assert.equal((await h.unlock.POST(post("lapsed", { workId: "w1", chapterId: "c7", method: "credits" }))).status, 403);
  const comp = await (await h.unlock.POST(post("boss", { workId: "w1", chapterId: "c8", method: "credits" }))).json();
  assert.equal(comp.free, true);
  assert.equal(h.fake.get("creatorBalances/creator").pendingKobo, rate * 10, "complimentary reads cost creators nothing and pay nothing");

  // A member using every credit in a month still leaves the platform at least 40% of their net fee.
  h.fake.put(`platinumCredits/sub_${period}`, { uid: "sub", period, allowance: config.PLATINUM_MONTHLY_CREDITS, used: 0, paidKobo: 0 });
  for (let i = 0; i < 30; i++) {
    h.fake.put(`series/w1/chapters/x${i}`, { chapterNumber: 10 + i, status: "published" });
    const r = await (await h.unlock.POST(post("sub", { workId: "w1", chapterId: `x${i}`, method: "credits" }))).json();
    assert.equal(r.success, true, JSON.stringify(r));
  }
  const full = h.fake.get(`platinumCredits/sub_${period}`);
  assert.equal(full.used, config.PLATINUM_MONTHLY_CREDITS);
  assert.ok(full.paidKobo <= Math.floor(183_000 * 0.6), "all credits together never exceed the member's 60% pool");

  // Month close: an accounting record, no new payouts.
  const past = "2026-09";
  const put = (id, data) => h.fake.put(`platinumRevenue/${id}`, { period: past, createdAt: "2026-09-01T00:00:00Z", ...data });
  put("ps_ref1_2026-09", { uid: "s1", source: "paystack", sourceRef: "ref1", amountKobo: 200_000, netKobo: 183_000 });
  put("ps_ref2_2026-09", { uid: "s2", source: "paystack", sourceRef: "ref2", amountKobo: 200_000 });
  put("ps_ref3_2026-09", { uid: "s3", source: "paystack", sourceRef: "ref3", amountKobo: 200_000, netKobo: 183_000 });
  h.fake.put("paystackCharges/ref3", { uid: "s3", kind: "platinum", refundStatus: "processed" });
  h.fake.put(`platinumCredits/s1_${past}`, { uid: "s1", period: past, allowance: 300, used: 120, paidKobo: 43_920 });
  // Animation: s1 finished 3 episodes by "animator"; s2 binge-watched 100 episodes by two animators;
  // the refunded s3 and a complimentary admin also watched (they fund nothing).
  h.fake.put("users/animator", creatorProfile({ displayName: "Animator" }));
  h.fake.put("users/animator2", creatorProfile({ displayName: "Animator Two" }));
  h.fake.put("creatorMonetization/animator", { status: "active" });
  h.fake.put("creatorMonetization/animator2", { status: "active" });
  // Not monetised: watched, but paid nothing, and takes nothing from the monetised animators.
  h.fake.put("users/animator3", creatorProfile({ displayName: "Animator Three" }));
  const watch = (viewer, creator, ep) => h.fake.put(`animationWatchReceipts/${viewer}_s_${ep}_${past}`, { viewerUid: viewer, creatorUid: creator, episodeId: ep, period: past, isPlatinum: true, serverVerified: true });
  for (let i = 0; i < 3; i++) watch("s1", "animator", "a" + i);
  watch("s1", "animator3", "d0");
  for (let i = 0; i < 60; i++) watch("s2", "animator", "b" + i);
  for (let i = 0; i < 40; i++) watch("s2", "animator2", "c" + i);
  watch("s3", "animator2", "refunded");
  watch("boss", "animator2", "comp");
  const before = JSON.stringify(h.fake.paths("creatorBalances/"));
  await assert.rejects(h.pool.closePlatinumPeriod(h.fake.db, "2099-11", "acct", Date.now()), /can be closed from/);
  const summary = await h.pool.closePlatinumPeriod(h.fake.db, past, "acct", Date.parse("2026-11-01T00:00:00Z"));
  assert.equal(summary.recognisedKobo, 600_000);
  assert.equal(summary.excludedRefundKobo, 200_000, "refunded subscriptions are excluded");
  assert.equal(summary.netKobo, 183_000 + config.netRevenueKobo(200_000), "older slices get an estimated net");
  assert.equal(summary.creditsPaidKobo, 43_920);
  // s1: rate floor(109,800 / 300) = 366 → 10 credits per episode = 3,660 × 3 = 10,980 (fits the 65,880 left).
  const s2Net = config.netRevenueKobo(200_000);
  const s2Pool = Math.floor(s2Net * 0.6);
  const anim1 = h.fake.get("creatorBalances/animator");
  const anim2 = h.fake.get("creatorBalances/animator2");
  // s2 asked for 100 × 10 credits' worth (more than their whole pool): scaled to the pool, 60:40.
  assert.equal(anim1.pendingKobo + anim2.pendingKobo, 10_980 + s2Pool, "animators get exactly what each member's unused pool allows");
  assert.ok(Math.abs(anim2.pendingKobo - Math.round(s2Pool * 0.4)) <= 1, "a binge is shared in proportion to watches");
  assert.equal(summary.animationPaidKobo, 10_980 + s2Pool);
  assert.equal(summary.episodeWatches, 104, "refunded and complimentary watches don't count");
  assert.equal(h.fake.get("creatorBalances/animator3"), undefined, "an animator without monetisation isn't paid");
  assert.equal(summary.platformKeptKobo, summary.netKobo - 43_920 - summary.animationPaidKobo);
  assert.ok(summary.platformKeptKobo >= Math.ceil(summary.netKobo * 0.4) - 2, "the platform always keeps at least 40% of net");
  assert.ok(h.fake.paths("creatorBalances/animator/ledgerEntries/").some((p) => p.endsWith("platinum_anim_2026-09")));
  assert.equal(JSON.stringify(h.fake.paths("creatorBalances/").filter((p) => !p.includes("animator"))), JSON.stringify(JSON.parse(before).filter((p) => !p.includes("animator"))), "only animators are paid at close");
  const again = await h.pool.closePlatinumPeriod(h.fake.db, past, "acct", Date.parse("2026-11-01T00:00:00Z"));
  assert.equal(again.status, "closed");
  assert.equal(h.fake.get("creatorBalances/animator").pendingKobo, anim1.pendingKobo, "closing twice never pays twice");

  // Posting the same deterministic entry twice is a no-op.
  assert.equal(await h.ledger.postEntryOnce(h.fake.db, { uid: "creator", entryId: `platinum_${past}`, type: "platinum_pool", amountKobo: 999, period: past, description: "x" }), true);
  assert.equal(await h.ledger.postEntryOnce(h.fake.db, { uid: "creator", entryId: `platinum_${past}`, type: "platinum_pool", amountKobo: 999, period: past, description: "dup" }), false);

  assertInvariant(h.fake, "platinum");
}

/* ------------------------------------------------------------------ payout runs */

function payoutWorld() {
  const now = new Date().toISOString();
  const bank = (extra = {}) => ({ bankName: "GTBank", accountNumber: "0123456789", accountName: "ADA OBI", recipientCode: "RCP_x", verified: true, updatedAt: now, ...extra });
  const h = harness({
    "users/acct": { displayName: "Accountant", isAdmin: true, adminType: "accountant" },
    "users/boss": { displayName: "Boss", isAdmin: true, adminType: "super" },
    "users/boss2": { displayName: "Other Boss", isAdmin: true },
    "users/a": creatorProfile({ displayName: "A" }), "users/a/payoutDetails/bank": bank({ recipientCode: "RCP_a" }),
    "users/b": creatorProfile({ displayName: "B" }), "users/b/payoutDetails/bank": bank({ recipientCode: "RCP_b" }),
    "users/c": creatorProfile({ displayName: "C (no bank)" }),
    "users/d": creatorProfile({ displayName: "D" }), "users/d/payoutDetails/bank": bank({ recipientCode: "RCP_d", changedAt: now }),
    "users/e": creatorProfile({ displayName: "E", isBanned: true }), "users/e/payoutDetails/bank": bank({ recipientCode: "RCP_e" }),
    "users/f": creatorProfile({ displayName: "F" }), "users/f/payoutDetails/bank": bank({ recipientCode: "RCP_f" }),
  });
  return h;
}

/** Already-payable money (as if its hold ended long ago). */
async function earn(h, uid, kobo, id = "seed") {
  await h.ledger.postEntryOnce(h.fake.db, { uid, entryId: `${id}_${uid}`, type: "chapter_unlock", amountKobo: kobo, period: "2026-11", description: "seed", held: false });
}
const actor = (h, uid) => { const p = h.fake.get(`users/${uid}`); return { uid, displayName: p.displayName, isSuperAdmin: p.isAdmin && (p.adminType ?? "super") === "super", isAccountant: p.adminType === "accountant" }; };

async function holdTests() {
  // A payout run releases matured earnings first and never pays anything still on hold.
  const h = payoutWorld();
  const old = new Date(Date.now() - 31 * DAY).toISOString();
  await h.ledger.postEntryOnce(h.fake.db, { uid: "a", entryId: "old_a", type: "tip", amountKobo: 150_000, period: "2026-10", description: "old", createdAt: old });
  await h.ledger.postEntryOnce(h.fake.db, { uid: "a", entryId: "new_a", type: "tip", amountKobo: 90_000, period: "2026-11", description: "new" });
  await h.ledger.postEntryOnce(h.fake.db, { uid: "f", entryId: "new_f", type: "chapter_unlock", amountKobo: 500_000, period: "2026-11", description: "new" });
  const run = await h.runs.prepareRun(h.fake.db, actor(h, "acct"), "Hold");
  assert.deepEqual(run.lines.map((l) => [l.uid, l.amountKobo]), [["a", 150_000]], "only matured money is paid");
  assert.equal(h.fake.get("creatorBalances/a").pendingKobo, 90_000);
  assert.equal(h.fake.get("creatorBalances/f").pendingKobo, 500_000);
  assert.equal(h.fake.get("creatorBalances/f").availableKobo ?? 0, 0);
  assertInvariant(h.fake, "hold");
}

async function payoutTests() {
  const h = payoutWorld();
  await earn(h, "a", 250_000); await earn(h, "b", 50_000); await earn(h, "c", 300_000);
  await earn(h, "d", 120_000); await earn(h, "e", 500_000); await earn(h, "f", 180_000);

  const run = await h.runs.prepareRun(h.fake.db, actor(h, "acct"), "November");
  assert.equal(run.status, "pending_approval");
  assert.deepEqual(run.lines.map((l) => l.uid).sort(), ["a", "f"]);
  assert.equal(run.totalKobo, 430_000);
  assert.deepEqual(run.held.map((x) => x.uid).sort(), ["c", "d", "e"], "no bank / bank just changed / suspended are held, still owed");
  assert.ok(run.held.find((x) => x.uid === "d").reason.includes("72 hours"));
  assert.equal(run.belowMinimumCount, 1);
  assert.equal(h.fake.get("creatorBalances/a").availableKobo, 0);
  assert.equal(h.fake.get("creatorBalances/a").reservedKobo, 250_000);
  assert.equal(h.fake.get("creatorBalances/c").availableKobo, 300_000);
  await assert.rejects(h.runs.prepareRun(h.fake.db, actor(h, "acct")), /still open/);
  assertInvariant(h.fake, "prepare");

  // Separation of duties and the kill switch.
  await assert.rejects(h.runs.sendRun(h.fake.db, actor(h, "acct"), run.id), /Only a Super Admin/);
  const sw = h.payoutSwitch;
  await sw.setPayoutSwitch(h.fake.db, actor(h, "boss"), { enabled: false });
  assert.equal(await sw.payoutsEnabled(h.fake.db), false, "off is one step, no reason needed");
  await assert.rejects(h.runs.sendRun(h.fake.db, actor(h, "boss"), run.id), /switched off/);
  assert.equal(h.fake.get(`payoutRuns/${run.id}`).status, "pending_approval", "a refused send changes nothing");
  // Only a Super Admin can switch it on, with a reason and the typed phrase.
  await assert.rejects(sw.setPayoutSwitch(h.fake.db, actor(h, "acct"), { enabled: true, note: "month end", confirm: sw.PAYOUT_ON_PHRASE }), /Only a Super Admin/);
  await assert.rejects(sw.setPayoutSwitch(h.fake.db, actor(h, "boss"), { enabled: true, note: "month end", confirm: "yes" }), /Type TURN ON PAYOUTS/);
  await assert.rejects(sw.setPayoutSwitch(h.fake.db, actor(h, "boss"), { enabled: true, note: "", confirm: sw.PAYOUT_ON_PHRASE }), /reason/);
  await assert.rejects(sw.setPayoutSwitch(h.fake.db, actor(h, "boss"), { enabled: "yes" }), /on or off/);
  // The host's emergency override beats the dashboard.
  env.CREATOR_PAYOUTS_FORCE_OFF = "true";
  await assert.rejects(sw.setPayoutSwitch(h.fake.db, actor(h, "boss"), { enabled: true, note: "month end", confirm: sw.PAYOUT_ON_PHRASE }), /emergency override/);
  h.fake.put("platformSettings/payouts", { enabled: true });
  assert.equal(await sw.payoutsEnabled(h.fake.db), false, "forced off even if the switch says on");
  await assert.rejects(h.runs.sendRun(h.fake.db, actor(h, "boss"), run.id), /switched off/);
  delete env.CREATOR_PAYOUTS_FORCE_OFF;
  h.fake.put("platformSettings/payouts", { enabled: false });
  const on = await sw.setPayoutSwitch(h.fake.db, actor(h, "boss"), { enabled: true, note: "December payouts", confirm: sw.PAYOUT_ON_PHRASE });
  assert.equal(on.enabled, true);
  assert.equal(on.note, "December payouts");
  const audit = h.fake.paths("payoutSwitchAudit/").map((p) => h.fake.get(p));
  assert.equal(audit.length, 2, "every real change is logged, repeats are not");
  assert.deepEqual(audit.map((a) => a.enabled).sort(), [false, true]);
  assert.ok(audit.every((a) => a.by === "boss" && typeof a.at === "string"));
  assert.ok(h.fake.paths("users/acct/notifications/").length >= 1, "other admins hear about it");

  // Balance must cover amounts + platform-paid fees, else back to pending with nothing sent.
  h.setPaystack(async (path) => (path === "/balance" ? { data: [{ currency: "NGN", balance: 430_000 }] } : assert.fail("must not transfer")));
  await assert.rejects(h.runs.sendRun(h.fake.db, actor(h, "boss"), run.id), /Insufficient Paystack balance/);
  assert.equal(h.fake.get(`payoutRuns/${run.id}`).status, "pending_approval");
  assert.equal(h.fake.get("creatorBalances/a").reservedKobo, 250_000);

  // Send: write-ahead payout entries, then Paystack accepts both as pending.
  h.setPaystack(async (path, init) => {
    if (path === "/balance") return { data: [{ currency: "NGN", balance: 10_000_000 }] };
    if (path === "/transfer/bulk") {
      const body = JSON.parse(init.body);
      assert.ok(body.transfers.every((t) => Number.isSafeInteger(t.amount)), "Paystack receives integer kobo");
      return { data: body.transfers.map((t) => ({ reference: t.reference, transfer_code: "TRF_" + t.recipient, status: "pending" })) };
    }
    throw new Error("unexpected " + path);
  });
  const sent = await h.runs.sendRun(h.fake.db, actor(h, "boss"), run.id);
  assert.equal(sent.status, "processing");
  assert.ok(sent.lines.every((l) => l.status === "processing" && l.transferCode));
  assert.equal(h.fake.get("creatorBalances/a").reservedKobo, 0);
  assert.equal(h.fake.get("creatorBalances/a").lifetimePaidOutKobo, 250_000);
  await assert.rejects(h.runs.sendRun(h.fake.db, actor(h, "boss"), run.id), /can't be sent/, "a run can never be sent twice");
  assertInvariant(h.fake, "send");

  const refA = sent.lines.find((l) => l.uid === "a").transferReference;
  const refF = sent.lines.find((l) => l.uid === "f").transferReference;
  assert.equal((await h.runs.applyTransferOutcome(h.fake.db, refA, { status: "paid" })).changed, true);
  assert.equal((await h.runs.applyTransferOutcome(h.fake.db, refA, { status: "paid" })).changed, false, "webhook replays are idempotent");
  await h.runs.applyTransferOutcome(h.fake.db, refF, { status: "paid" });
  assert.equal(h.fake.get(`payoutRuns/${run.id}`).status, "completed");

  // The old webhook ignored a reversal after success. Now the money is owed again.
  await h.runs.applyTransferOutcome(h.fake.db, refA, { status: "reversed", reason: "Account closed" });
  assert.equal(h.fake.get("creatorBalances/a").availableKobo, 250_000);
  assert.equal(h.fake.get("creatorBalances/a").lifetimePaidOutKobo, 0);
  assert.equal(h.fake.get(`payoutRuns/${run.id}`).status, "completed_with_failures");
  assert.equal((await h.runs.applyTransferOutcome(h.fake.db, refA, { status: "reversed" })).changed, false);
  assert.equal(h.fake.get("creatorBalances/a").availableKobo, 250_000, "a replayed reversal never credits twice");
  assertInvariant(h.fake, "reversal");

  // Paystack later says the "reversed" transfer actually landed: corrected, not paid twice.
  await h.runs.applyTransferOutcome(h.fake.db, refA, { status: "paid" });
  assert.equal(h.fake.get("creatorBalances/a").availableKobo, 0);
  assert.ok(h.fake.get(`payoutRuns/${run.id}`).reviewRequired);
  assertInvariant(h.fake, "late success");

  // Next run: the preparer can't approve their own run; a definitive Paystack refusal returns money.
  await earn(h, "a", 150_000, "more");
  const run2 = await h.runs.prepareRun(h.fake.db, actor(h, "boss"));
  assert.deepEqual(run2.lines.map((l) => l.uid), ["a"]);
  await assert.rejects(h.runs.sendRun(h.fake.db, actor(h, "boss"), run2.id), /someone else/);
  h.setPaystack(async (path) => {
    if (path === "/balance") return { data: [{ currency: "NGN", balance: 10_000_000 }] };
    throw new HttpError(400, "Recipient is invalid");
  });
  const refused = await h.runs.sendRun(h.fake.db, actor(h, "boss2"), run2.id);
  assert.equal(refused.lines[0].status, "failed");
  assert.equal(h.fake.get("creatorBalances/a").availableKobo, 150_000, "refused transfers are owed again");
  assertInvariant(h.fake, "refused");

  // Ambiguous network failure: lines stay in transfer until Paystack confirms by reference.
  const run3 = await h.runs.prepareRun(h.fake.db, actor(h, "acct"));
  h.setPaystack(async (path) => {
    if (path === "/balance") return { data: [{ currency: "NGN", balance: 10_000_000 }] };
    throw new HttpError(502, "Couldn't reach Paystack.");
  });
  const unknown = await h.runs.sendRun(h.fake.db, actor(h, "boss"), run3.id);
  assert.equal(unknown.lines[0].status, "processing");
  assert.match(h.fake.get(`payoutRuns/${run3.id}`).lastError, /Check status/);
  h.setPaystack(async (path) => {
    assert.match(path, /^\/transfer\/verify\//);
    return { data: { status: "success", transfer_code: "TRF_late" } };
  });
  const reconciled = await h.runs.reconcileRun(h.fake.db, run3.id);
  assert.equal(reconciled.lines[0].status, "paid");
  assert.equal(reconciled.status, "completed");
  assertInvariant(h.fake, "reconcile");

  // Rejecting releases every reservation.
  await earn(h, "f", 200_000, "dec");
  const run4 = await h.runs.prepareRun(h.fake.db, actor(h, "acct"));
  await assert.rejects(h.runs.closeRunWithoutSending(h.fake.db, actor(h, "acct"), run4.id, "reject", "no"), /Only a Super Admin/);
  await assert.rejects(h.runs.closeRunWithoutSending(h.fake.db, actor(h, "boss"), run4.id, "reject", ""), /why/);
  const rejected = await h.runs.closeRunWithoutSending(h.fake.db, actor(h, "boss"), run4.id, "reject", "Wrong month");
  assert.equal(rejected.status, "rejected");
  assert.ok(rejected.lines.every((l) => l.status === "released"));
  assert.equal(h.fake.get("creatorBalances/f").availableKobo, 200_000);
  assert.equal(h.fake.get("creatorBalances/f").reservedKobo, 0);
  assertInvariant(h.fake, "reject");

  // Adjustments need two different people.
  const adj = await h.adjustments.proposeAdjustment(h.fake.db, actor(h, "acct"), { uid: "b", amountKobo: 60_000, reason: "Missed unlocks during outage on 3 Nov" });
  await assert.rejects(h.adjustments.decideAdjustment(h.fake.db, actor(h, "acct"), adj.id, true), /Only a Super Admin/);
  const selfAdj = await h.adjustments.proposeAdjustment(h.fake.db, actor(h, "boss"), { uid: "b", amountKobo: 1_000, reason: "Self-approval attempt here" });
  await assert.rejects(h.adjustments.decideAdjustment(h.fake.db, actor(h, "boss"), selfAdj.id, true), /someone else/);
  await h.adjustments.decideAdjustment(h.fake.db, actor(h, "boss"), adj.id, true);
  await assert.rejects(h.adjustments.decideAdjustment(h.fake.db, actor(h, "boss2"), adj.id, true), /already approved/);
  assert.equal(h.fake.get("creatorBalances/b").availableKobo, 110_000);
  await assert.rejects(h.adjustments.proposeAdjustment(h.fake.db, actor(h, "acct"), { uid: "b", amountKobo: 1, reason: "short" }), /at least 10/);
  assertInvariant(h.fake, "adjustments");
}

(async () => {
  pureTests();
  await unlockAndTipTests();
  await platinumTests();
  await holdTests();
  await payoutTests();
  console.log("Creator ledger: kobo maths, net-of-VAT-and-fees shares, 30-day hold, Platinum credits and month close, payout runs (reserve, send, fees, reversals, reconcile, reject) and two-person adjustments passed.");
})().catch((error) => { console.error(error); process.exitCode = 1; });

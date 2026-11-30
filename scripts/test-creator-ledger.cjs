"use strict";
/**
 * Behaviour tests for the creator ledger, Platinum pool and payout engine. These execute the REAL
 * route handlers and server modules against an in-memory Firestore (scripts/fake-firestore.cjs)
 * and a scripted Paystack, then check money invariants after every scenario:
 *   Σ ledgerEntries.amountKobo == availableKobo + reservedKobo   (for every creator)
 */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const env = { CREATOR_PAYOUTS_ENABLED: "true" };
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

  // Fees are platform-paid and tiered.
  assert.equal(config.paystackTransferFeeKobo(500_000), 1_000);
  assert.equal(config.paystackTransferFeeKobo(500_001), 2_500);
  assert.equal(config.paystackTransferFeeKobo(5_000_001), 5_000);
  assert.equal(config.formatKobo(-123456), "−₦1,234.56");
}

/* ------------------------------------------------------------------ integration harness */

function harness(initial) {
  const fake = createFakeFirestore(initial);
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
    receipt: load("app/api/reading/receipt/route.ts"),
    ledger: load("lib/server/creatorLedger.ts"),
    pool: load("lib/server/platinumPool.ts"),
    runs: load("lib/server/payoutRuns.ts"),
    adjustments: load("lib/server/ledgerAdjustments.ts"),
  };
}

const post = (uid, body) => new Request("https://test.local/api", { method: "POST", headers: { "x-test-uid": uid, "Content-Type": "application/json" }, body: JSON.stringify(body) });

function assertInvariant(fake, label) {
  for (const balancePath of fake.paths("creatorBalances/").filter((p) => p.split("/").length === 2)) {
    const b = fake.get(balancePath);
    const entries = fake.paths(balancePath + "/ledgerEntries/").map((p) => fake.get(p));
    const sum = entries.reduce((s, e) => s + e.amountKobo, 0);
    assert.equal(sum, (b.availableKobo ?? 0) + (b.reservedKobo ?? 0), `${label}: Σ entries == available + reserved for ${balancePath}`);
    assert.ok(entries.every((e) => Number.isSafeInteger(e.amountKobo)), `${label}: integer kobo only`);
  }
}

const creatorProfile = (extra = {}) => ({ displayName: "Ada", isCreator: true, isVerified: true, verifiedType: "creator", coins: 0, paidCoins: 0, bonusCoins: 0, ...extra });
// 100 Purchased Coins bought at the best pack rate (₦4.375 each → ₦437.50 cost basis).
const pricedReader = (extra = {}) => ({ displayName: "Reader", coins: 100, paidCoins: 100, bonusCoins: 0, ...extra });
const pricedControl = { pricedPaidCoins: 100, paidCoinCostBasisNGN: 437.5 };

/* ------------------------------------------------------------------ earnings at event time */

async function unlockAndTipTests() {
  const h = harness({
    "users/reader": pricedReader(),
    "coinWalletControls/reader": pricedControl,
    "users/creator": creatorProfile(),
    "users/plainreader": { displayName: "Not a creator", coins: 0 },
    "publishedSeries/work1": { source: "creator", authorId: "creator", pricingMode: "fixed", fixedChapterPrice: 10, title: "Ìtàn" },
    "series/work1/chapters/ch6": { chapterNumber: 6, status: "published" },
  });

  const res = await h.unlock.POST(post("reader", { workId: "work1", chapterId: "ch6" }));
  assert.equal(res.status, 200);
  const balance = h.fake.get("creatorBalances/creator");
  // 10 coins × ₦4.375 = ₦43.75 → 4375 kobo × 70% = 3062 kobo (floor).
  assert.equal(balance.availableKobo, 3062);
  assert.equal(balance.lifetimeEarnedKobo, 3062);
  assert.deepEqual(balance.workEarnedKobo, { work1: 3062 }, "each work card shows what that work earned");
  const [entryPath] = h.fake.paths("creatorBalances/creator/ledgerEntries/");
  const entry = h.fake.get(entryPath);
  assert.equal(entry.type, "chapter_unlock");
  assert.equal(entry.period.length, 7);
  assert.ok(!JSON.stringify(entry).includes("reader"), "a creator's ledger entry never names the reader");
  const readerTx = h.fake.paths("users/reader/transactions/").map((p) => h.fake.get(p))[0];
  assert.equal(readerTx.creatorEarningKobo, 3062);
  assert.equal(readerTx.creatorLedgerEntryId, entryPath.split("/").pop());

  // Unlocking again is a no-op: no second charge, no second earning.
  const again = await (await h.unlock.POST(post("reader", { workId: "work1", chapterId: "ch6" }))).json();
  assert.equal(again.alreadyUnlocked, true);
  assert.equal(h.fake.get("creatorBalances/creator").availableKobo, 3062);

  // Tip 20 Purchased Coins → 20 × ₦4.375 = ₦87.50 → 8750 × 85% = 7437 kobo of CASH.
  const tipRes = await h.tip.POST(post("x", { idToken: "reader", toCreatorId: "creator", coins: 20 }));
  assert.equal(tipRes.status, 200, await tipRes.clone().text());
  assert.equal((await tipRes.json()).creatorEarningKobo, 7437);
  assert.equal(h.fake.get("creatorBalances/creator").availableKobo, 3062 + 7437);
  assert.equal(h.fake.get("users/creator").paidCoins, 0, "tips are cash for the creator, never ALSO spendable Purchased Coins");
  assert.equal(h.fake.get("users/reader").paidCoins, 70);
  assert.deepEqual(h.fake.get("creatorBalances/creator").workEarnedKobo, { work1: 3062 }, "a profile tip belongs to no work");
  assert.equal(JSON.stringify(h.ledger.readWorkEarnings(h.fake.get("creatorBalances/creator"))), JSON.stringify({ work1: 3062 }));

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
  assert.equal(h.fake.get("creatorBalances/creator").availableKobo, 3062 + 7437);

  assertInvariant(h.fake, "unlock/tip");
}

/* ------------------------------------------------------------------ Platinum */

async function platinumTests() {
  const future = new Date(Date.now() + 20 * 86400000).toISOString();
  const h = harness({
    "users/sub": { displayName: "Subscriber", isPlatinum: true, platinumUntil: future },
    "users/lapsed": { displayName: "Lapsed", isPlatinum: true, platinumUntil: "2020-01-01T00:00:00.000Z" },
    "users/creator": creatorProfile(),
    "users/creator2": creatorProfile({ displayName: "Bola" }),
    "publishedSeries/w1": { source: "creator", authorId: "creator", title: "One" },
    "series/w1/chapters/c1": { chapterNumber: 1, status: "published" },
    "series/w1/chapters/c2": { chapterNumber: 2, status: "published" },
    "publishedSeries/classic": { source: "public_domain", isClassic: true, authorId: "creator" },
    "series/classic/chapters/c1": { chapterNumber: 1 },
  });

  const r1 = await (await h.receipt.POST(post("sub", { workId: "w1", chapterId: "c1" }))).json();
  assert.equal(r1.counted, true);
  const dup = await (await h.receipt.POST(post("sub", { workId: "w1", chapterId: "c1" }))).json();
  assert.equal(dup.duplicate, true, "re-opening a chapter in the same month counts once");
  assert.equal((await (await h.receipt.POST(post("lapsed", { workId: "w1", chapterId: "c1" }))).json()).counted, false);
  assert.equal((await (await h.receipt.POST(post("creator", { workId: "w1", chapterId: "c1" }))).json()).counted, false, "own reads never count");
  assert.equal((await (await h.receipt.POST(post("sub", { workId: "classic", chapterId: "c1" }))).json()).counted, false, "classics earn nobody");
  assert.equal(h.fake.paths("platinumReadReceipts/").length, 1);

  // Close a past month with scripted inputs: two subscribers, one refunded charge.
  const period = "2026-09";
  const put = (id, data) => h.fake.put(`platinumRevenue/${id}`, { period, createdAt: "2026-09-01T00:00:00Z", ...data });
  put("ps_ref1_2026-09", { uid: "s1", source: "paystack", sourceRef: "ref1", amountKobo: 200_000 });
  put("ps_ref2_2026-09", { uid: "s2", source: "paystack", sourceRef: "ref2", amountKobo: 200_000 });
  put("ps_ref3_2026-09", { uid: "s3", source: "paystack", sourceRef: "ref3", amountKobo: 200_000 });
  h.fake.put("paystackCharges/ref3", { uid: "s3", kind: "platinum", refundStatus: "processed" });
  const receipt = (reader, creator, ch) => h.fake.put(`platinumReadReceipts/${period}_${reader}_w_${ch}`, { period, readerUid: reader, creatorUid: creator, serverVerified: true });
  for (let i = 0; i < 50; i++) receipt("s1", "creator", "c" + i);
  receipt("s2", "creator", "x1"); receipt("s2", "creator2", "x2");
  receipt("s3", "creator2", "y1");
  h.fake.put(`animationWatchReceipts/a1_${period}`, { period, viewerUid: "s2", creatorUid: "creator2", isPlatinum: true, serverVerified: true });

  await assert.rejects(h.pool.closePlatinumPeriod(h.fake.db, "2026-11", "acct", Date.now()), /can be closed from/);
  const summary = await h.pool.closePlatinumPeriod(h.fake.db, period, "acct", Date.parse("2026-11-01T00:00:00Z"));
  // s1: 60% of 200,000 → creator. s2: 120,000 split 1:2 (one chapter vs chapter + episode).
  assert.equal(h.fake.get("creatorBalances/creator").availableKobo, 120_000 + 40_000);
  assert.equal(h.fake.get("creatorBalances/creator2").availableKobo, 80_000);
  assert.equal(summary.excludedRefundKobo, 200_000, "refunded subscriptions fund nobody");
  assert.equal(summary.allocatedKobo, 240_000);
  assert.equal(summary.entriesPosted, 2);
  const again = await h.pool.closePlatinumPeriod(h.fake.db, period, "acct", Date.parse("2026-11-01T00:00:00Z"));
  assert.equal(again.status, "closed");
  assert.equal(h.fake.get("creatorBalances/creator").availableKobo, 160_000, "closing twice never pays twice");

  // Posting the same deterministic entry twice is a no-op.
  assert.equal(await h.ledger.postEntryOnce(h.fake.db, { uid: "creator", entryId: `platinum_${period}`, type: "platinum_pool", amountKobo: 999, period, description: "dup" }), false);
  assert.equal(h.fake.get("creatorBalances/creator").availableKobo, 160_000);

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

async function earn(h, uid, kobo, id = "seed") {
  await h.ledger.postEntryOnce(h.fake.db, { uid, entryId: `${id}_${uid}`, type: "chapter_unlock", amountKobo: kobo, period: "2026-11", description: "seed" });
}
const actor = (h, uid) => { const p = h.fake.get(`users/${uid}`); return { uid, displayName: p.displayName, isSuperAdmin: p.isAdmin && (p.adminType ?? "super") === "super", isAccountant: p.adminType === "accountant" }; };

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
  env.CREATOR_PAYOUTS_ENABLED = "false";
  await assert.rejects(h.runs.sendRun(h.fake.db, actor(h, "boss"), run.id), /switched off/);
  env.CREATOR_PAYOUTS_ENABLED = "true";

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
  await payoutTests();
  console.log("Creator ledger: kobo maths, event-time accrual, user-centric Platinum close, payout runs (reserve, send, fees, reversals, reconcile, reject) and two-person adjustments passed.");
})().catch((error) => { console.error(error); process.exitCode = 1; });

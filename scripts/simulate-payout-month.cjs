"use strict";
/**
 * Payout month simulation: runs the REAL unlock, tip, ledger, Platinum and payout-run code against
 * an in-memory Firestore and a scripted Paystack, and prints what every creator earned, what they
 * were paid, and what the platform kept. No network, no real money.
 *
 *   npm run simulate:payouts
 *
 * The story it plays out:
 *   Day 0    Readers buy coins, unlock chapters and tip creators. A Platinum member spends credits.
 *            A reader also buys chapters of a public-domain classic (platform revenue, no creator).
 *            The accountant tries to prepare a payout: nothing is payable yet (31-day hold).
 *   Day 31   Earnings mature. The accountant prepares a run. Creators without a verified bank,
 *            with a bank changed in the last 72 hours, or owed under ₦1,000 are held back.
 *            Sending is refused while the payout switch is off. The owner (Super Admin) switches
 *            it on, but can't send a run they prepared themselves, so the accountant prepares and
 *            the owner sends. One transfer is reversed by the bank and the money returns.
 *   Day 35   A second run pays the returned money and the creator whose bank change has cleared.
 * After every step it checks Σ ledger entries == available + reserved + pending for every creator.
 */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const env = {};
const DAY = 86_400_000;
const config = loadTs("lib/earningsConfig.ts");
const naira = (kobo) => config.formatKobo(kobo);

/* ------------------------------------------------------------------ world */

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const period = config.periodKeyOf(new Date());
const bank = (code, extra = {}) => ({ bankName: "GTBank", accountNumber: "01234567" + code.length, accountName: code.toUpperCase(), recipientCode: "RCP_" + code, verified: true, updatedAt: iso(now - 60 * DAY), ...extra });
const creator = (displayName) => ({ displayName, isCreator: true, isVerified: true, verifiedType: "creator", coins: 0, paidCoins: 0, bonusCoins: 0 });
// Each reader bought the ₦4,375 pack: 1,000 Purchased Coins, ₦4,000 kept after VAT and the Paystack fee.
const COINS = 1000, GROSS_NGN = 4375, NET_NGN = 4000;
const reader = (n) => ({ displayName: `Reader ${n}`, coins: COINS, paidCoins: COINS, bonusCoins: 0 });
const readerControl = { pricedPaidCoins: COINS, paidCoinCostBasisNGN: GROSS_NGN, paidCoinNetBasisNGN: NET_NGN };

const CREATORS = {
  ada: { name: "Ada (comic, bank verified)", price: 10 },
  bayo: { name: "Bayo (changed bank yesterday)", price: 8 },
  chi: { name: "Chi (never added a bank)", price: 6 },
  dami: { name: "Dami (small earner)", price: 3 },
  eme: { name: "Eme (bank later rejects the transfer)", price: 5 },
};
const READERS = 40;

function world() {
  const docs = {
    "users/acct": { displayName: "Accountant", isAdmin: true, adminType: "accountant" },
    "users/owner": { displayName: "Owner", isAdmin: true, adminType: "super" },
    "users/plat": { displayName: "Platinum member", isPlatinum: true, platinumUntil: iso(now + 20 * DAY), coins: 0, paidCoins: 0, bonusCoins: 0 },
    // ₦2,000 monthly Platinum this month: ₦1,830 kept after VAT and the fee.
    [`platinumRevenue/ps_plat_${period}`]: { uid: "plat", source: "paystack", sourceRef: "plat", period, amountKobo: 200_000, netKobo: 183_000 },
    // A public-domain classic an admin priced at 4 coins a chapter. Nobody on Ileotaku owns it.
    "publishedSeries/classic": { isClassic: true, source: "public_domain", authorId: "", pricingMode: "fixed", fixedChapterPrice: 4, format: "prose", title: "A public-domain classic" },
  };
  for (let c = 6; c <= 15; c++) docs[`series/classic/chapters/k${c}`] = { chapterNumber: c, status: "published", content: `chapter ${c}` };
  for (const [uid, info] of Object.entries(CREATORS)) {
    docs[`users/${uid}`] = creator(info.name);
    docs[`creatorMonetization/${uid}`] = { status: "active" };
    docs[`publishedSeries/${uid}_work`] = { source: "creator", authorId: uid, pricingMode: "fixed", fixedChapterPrice: info.price, title: `${uid}'s series` };
    for (let c = 6; c <= 15; c++) docs[`series/${uid}_work/chapters/${uid}${c}`] = { chapterNumber: c, status: "published" };
  }
  docs["users/ada/payoutDetails/bank"] = bank("ada");
  docs["users/bayo/payoutDetails/bank"] = bank("bayo", { changedAt: iso(now - 1 * DAY) });
  docs["users/dami/payoutDetails/bank"] = bank("dami");
  docs["users/eme/payoutDetails/bank"] = bank("eme");
  for (let r = 1; r <= READERS; r++) { docs[`users/r${r}`] = reader(r); docs[`coinWalletControls/r${r}`] = readerControl; }
  // No platformSettings/payouts document: the payout switch starts OFF, as it does in production.
  return docs;
}

function harness() {
  const fake = createFakeFirestore(world());
  const paystack = { handler: async () => { throw new HttpError(502, "unscripted Paystack call"); }, transfers: [] };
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
    "@/types": { NotificationType: { EARNINGS_MILESTONE: "earnings_milestone", COINS_RECEIVED: "coins_received" } },
    "./paystackServer": { paystack: (path, init) => paystack.handler(path, init) },
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
  };
  const load = (file) => loadTs(file, mocks, { process: { env }, Response, Request });
  return {
    fake, paystack,
    unlock: load("app/api/chapters/unlock/route.ts"),
    tip: load("app/api/tip-creator/route.ts"),
    ledger: load("lib/server/creatorLedger.ts"),
    runs: load("lib/server/payoutRuns.ts"),
    payoutSwitch: load("lib/server/payoutSwitch.ts"),
  };
}

const post = (uid, body) => new Request("https://sim.local/api", { method: "POST", headers: { "x-test-uid": uid, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const actor = (h, uid) => { const p = h.fake.get(`users/${uid}`); return { uid, displayName: p.displayName, isSuperAdmin: p.isAdmin === true && (p.adminType ?? "super") === "super", isAccountant: p.adminType === "accountant" }; };

function checkInvariant(h, label) {
  for (const path of h.fake.paths("creatorBalances/").filter((p) => p.split("/").length === 2)) {
    const b = h.fake.get(path);
    const sum = h.fake.paths(path + "/ledgerEntries/").map((p) => h.fake.get(p)).reduce((s, e) => s + e.amountKobo, 0);
    assert.equal(sum, (b.availableKobo ?? 0) + (b.reservedKobo ?? 0) + (b.pendingKobo ?? 0), `${label}: ledger doesn't balance for ${path}`);
  }
}

const log = (...lines) => { for (const line of lines) console.log(line); };
const heading = (text) => log("", `── ${text} ${"─".repeat(Math.max(0, 70 - text.length))}`);
const pad = (s, n) => String(s).padEnd(n);
const rpad = (s, n) => String(s).padStart(n);

/* ------------------------------------------------------------------ simulation */

async function main() {
  const h = harness();
  const coinsSpent = { creator: 0, classic: 0, tips: 0 };

  heading("Day 0 · readers spend");
  // Every reader unlocks a few paid chapters from a few creators; heavier readers read more.
  let unlocks = 0;
  for (let r = 1; r <= READERS; r++) {
    const uid = `r${r}`;
    const picks = Object.keys(CREATORS).filter((_, i) => (r + i) % 3 !== 0); // ~2/3 of creators each
    const chapters = 2 + (r % 5);
    for (const c of picks) for (let n = 6; n < 6 + chapters; n++) {
      if (c === "ada" || c === "bayo" || c === "eme" || (c === "chi" && r <= 25) || (c === "dami" && r <= 6)) {
        const res = await (await h.unlock.POST(post(uid, { workId: `${c}_work`, chapterId: `${c}${n}` }))).json();
        assert.equal(res.success, true, JSON.stringify(res));
        coinsSpent.creator += CREATORS[c].price; unlocks++;
      }
    }
    if (r % 4 === 0) {
      const res = await (await h.unlock.POST(post(uid, { workId: "classic", chapterId: `k${6 + (r % 10)}` }))).json();
      assert.equal(res.success, true, JSON.stringify(res));
      coinsSpent.classic += 4; unlocks++;
    }
    if (r % 5 === 0) {
      const to = r % 10 === 0 ? "ada" : "eme";
      const res = await h.tip.POST(post("x", { idToken: uid, toCreatorId: to, coins: 50 }));
      assert.equal(res.status, 200, await res.clone().text());
      coinsSpent.tips += 50;
    }
  }
  // One Platinum member spends 30 monthly credits on Ada's chapters.
  for (const n of [13, 14, 15]) {
    const res = await (await h.unlock.POST(post("plat", { workId: "ada_work", chapterId: `ada${n}`, method: "credits" }))).json();
    assert.equal(res.success, true, JSON.stringify(res));
  }
  checkInvariant(h, "after spending");
  log(`${READERS} readers each bought ${COINS} coins for ₦${GROSS_NGN.toLocaleString()} (₦${NET_NGN.toLocaleString()} kept after VAT and the Paystack fee).`,
    `${unlocks} paid chapter unlocks, ${coinsSpent.tips} coins of tips, 30 Platinum credits used.`,
    `Coins spent: ${coinsSpent.creator} on creators' chapters, ${coinsSpent.tips} on tips, ${coinsSpent.classic} on the public-domain classic.`);
  assert.equal(h.fake.paths("creatorBalances/").filter((p) => p.split("/").length === 2).length, Object.keys(CREATORS).length, "the classic created no creator balance");

  heading("Day 0 · accountant tries to pay out");
  const early = await h.runs.prepareRun(h.fake.db, actor(h, "acct"), "Too early");
  assert.equal(early.status, "cancelled");
  assert.equal(early.lines.length, 0);
  log(`Run ${early.id}: ${early.decisionNote} Everything is still inside the 31-day hold.`);

  heading("Day 31 · earnings mature");
  const matured = await h.ledger.matureCreatorEarnings(h.fake.db, { nowMs: Date.now() + 31 * DAY });
  checkInvariant(h, "after maturing");
  log(`${naira(matured)} moved from pending to payable.`);

  heading("Day 31 · accountant prepares the run");
  const run1 = await h.runs.prepareRun(h.fake.db, actor(h, "acct"), "Month-end payout");
  checkInvariant(h, "after prepare");
  log(`Run ${run1.id}: ${run1.lines.length} creators, ${naira(run1.totalKobo)} reserved.`);
  for (const line of run1.lines) log(`  pays   ${pad(CREATORS[line.uid].name, 40)} ${rpad(naira(line.amountKobo), 12)}`);
  for (const held of run1.held) log(`  holds  ${pad(CREATORS[held.uid].name, 40)} ${rpad(naira(held.availableKobo ?? 0), 12)}  ${held.reason}`);
  if (run1.belowMinimumCount) log(`  ${run1.belowMinimumCount} creator(s) below the ₦1,000 minimum keep ${naira(run1.belowMinimumKobo)} owed for next time.`);
  assert.deepEqual(run1.lines.map((l) => l.uid).sort(), ["ada", "eme"]);
  assert.deepEqual(run1.held.map((x) => x.uid).sort(), ["bayo", "chi"]);
  assert.equal(run1.belowMinimumCount, 1);

  heading("Day 31 · sending");
  const sw = h.payoutSwitch;
  assert.equal(await sw.payoutsEnabled(h.fake.db), false, "the switch starts off");
  await assert.rejects(h.runs.sendRun(h.fake.db, actor(h, "owner"), run1.id), /switched off/);
  log("Owner taps Send: refused, the payout switch is off. Nothing moved.");
  await assert.rejects(sw.setPayoutSwitch(h.fake.db, actor(h, "acct"), { enabled: true, note: "month end", confirm: sw.PAYOUT_ON_PHRASE }), /Only a Super Admin/);
  log("Accountant tries to switch payouts on: refused, Super Admin only.");
  await sw.setPayoutSwitch(h.fake.db, actor(h, "owner"), { enabled: true, note: "First creator payout", confirm: sw.PAYOUT_ON_PHRASE });
  log(`Owner switches payouts on (reason "First creator payout", typed ${sw.PAYOUT_ON_PHRASE}).`);
  await assert.rejects(h.runs.sendRun(h.fake.db, actor(h, "acct"), run1.id), /Only a Super Admin/);
  log("Accountant tries to send their own run: refused, sending needs a Super Admin.");

  const fees = run1.lines.reduce((s, l) => s + config.paystackTransferFeeKobo(l.amountKobo), 0);
  h.paystack.handler = async (path, init) => {
    if (path === "/balance") return { data: [{ currency: "NGN", balance: run1.totalKobo + fees + 500_000 }] };
    if (path === "/transfer/bulk") {
      const body = JSON.parse(init.body);
      h.paystack.transfers.push(...body.transfers);
      return { data: body.transfers.map((t) => ({ reference: t.reference, transfer_code: "TRF_" + t.recipient, status: "pending" })) };
    }
    throw new Error("unexpected Paystack call " + path);
  };
  const sent = await h.runs.sendRun(h.fake.db, actor(h, "owner"), run1.id);
  checkInvariant(h, "after send");
  log(`Owner sends: ${sent.lines.length} transfers handed to Paystack (${naira(run1.totalKobo)} plus ${naira(fees)} transfer fees, paid by the platform).`);
  const ref = (uid) => sent.lines.find((l) => l.uid === uid).transferReference;
  await h.runs.applyTransferOutcome(h.fake.db, ref("ada"), { status: "paid" });
  await h.runs.applyTransferOutcome(h.fake.db, ref("eme"), { status: "failed", reason: "Account closed" });
  checkInvariant(h, "after outcomes");
  log(`Paystack webhook: Ada paid. Eme's bank rejected the transfer, so ${naira(h.fake.get("creatorBalances/eme").availableKobo)} is owed to Eme again.`);
  log(`Run status: ${h.fake.get(`payoutRuns/${run1.id}`).status}.`);

  heading("Day 35 · second run");
  // Bayo's bank change is now 5 days old; Eme fixed their bank details 4 days ago.
  h.fake.put("users/bayo/payoutDetails/bank", bank("bayo", { changedAt: iso(now - 5 * DAY) }));
  h.fake.put("users/eme/payoutDetails/bank", bank("eme", { recipientCode: "RCP_eme2", changedAt: iso(now - 4 * DAY) }));
  const run2 = await h.runs.prepareRun(h.fake.db, actor(h, "acct"), "Catch-up payout");
  log(`Run ${run2.id}: ${run2.lines.map((l) => `${l.uid} ${naira(l.amountKobo)}`).join(", ")}.`);
  assert.deepEqual(run2.lines.map((l) => l.uid).sort(), ["bayo", "eme"]);
  const sent2 = await h.runs.sendRun(h.fake.db, actor(h, "owner"), run2.id);
  for (const line of sent2.lines) await h.runs.applyTransferOutcome(h.fake.db, line.transferReference, { status: "paid" });
  checkInvariant(h, "after second run");
  log(`Both paid. Run status: ${h.fake.get(`payoutRuns/${run2.id}`).status}.`);

  /* ---------------------------------------------------------------- report */

  heading("Creators");
  log(`${pad("Creator", 40)} ${rpad("Earned", 12)} ${rpad("Paid out", 12)} ${rpad("Still owed", 12)}`);
  let earnedTotal = 0, paidTotal = 0;
  for (const uid of Object.keys(CREATORS)) {
    const b = h.fake.get(`creatorBalances/${uid}`);
    const owed = (b.availableKobo ?? 0) + (b.reservedKobo ?? 0) + (b.pendingKobo ?? 0);
    earnedTotal += b.lifetimeEarnedKobo; paidTotal += b.lifetimePaidOutKobo ?? 0;
    assert.equal(b.lifetimeEarnedKobo, (b.lifetimePaidOutKobo ?? 0) + owed, `${uid}: earned == paid + owed`);
    log(`${pad(CREATORS[uid].name, 40)} ${rpad(naira(b.lifetimeEarnedKobo), 12)} ${rpad(naira(b.lifetimePaidOutKobo ?? 0), 12)} ${rpad(naira(owed), 12)}`);
  }
  log(`${pad("All creators", 40)} ${rpad(naira(earnedTotal), 12)} ${rpad(naira(paidTotal), 12)} ${rpad(naira(earnedTotal - paidTotal), 12)}`);

  heading("Platform");
  const netPerCoinKobo = (NET_NGN * 100) / COINS;
  const grossSales = READERS * GROSS_NGN * 100 + 200_000;
  const coinNetSpent = (coinsSpent.creator + coinsSpent.tips + coinsSpent.classic) * netPerCoinKobo;
  const classicNet = coinsSpent.classic * netPerCoinKobo;
  const creatorFromCoins = earnedTotal - h.fake.get(`platinumCredits/plat_${period}`).paidKobo;
  const unspentCoins = READERS * COINS - (coinsSpent.creator + coinsSpent.tips + coinsSpent.classic);
  const transferFees = [...run1.lines, ...run2.lines].reduce((s, l) => s + config.paystackTransferFeeKobo(l.amountKobo), 0);
  log(`Sales: ${READERS} coin packs + 1 Platinum month = ${naira(grossSales)} charged to customers.`,
    `Coins spent were worth ${naira(coinNetSpent)} after VAT and Paystack fees:`,
    `  ${naira(creatorFromCoins)} went to creators (70% of unlocks, 85% of tips),`,
    `  ${naira(classicNet)} from the public-domain classic stays with the platform (no creator share),`,
    `  ${naira(coinNetSpent - creatorFromCoins)} kept by the platform in total, before the payout transfer fees below.`,
    `Platinum: ₦2,000 charged, ₦1,830 kept; 30 credits paid Ada ${naira(h.fake.get(`platinumCredits/plat_${period}`).paidKobo)} (closed into the monthly pool at month end).`,
    `Payout transfer fees paid by the platform: ${naira(transferFees)}.`,
    `${unspentCoins.toLocaleString()} purchased coins are still in readers' wallets: money the platform holds for them, not revenue yet.`);

  heading("Checks");
  log("✓ Σ ledger entries == available + reserved + pending for every creator, after every step",
    "✓ earned == paid out + still owed for every creator",
    "✓ nothing was payable before the 31-day hold ended",
    "✓ no bank / recent bank change / under ₦1,000 were held, and their money stayed owed",
    "✓ sending was refused while the switch was off, and only a Super Admin could switch it on",
    "✓ a reversed transfer returned the money, and the next run paid it",
    "✓ the public-domain classic created no creator earnings",
    `✓ Paystack saw ${h.paystack.transfers.length} transfers, never the same reference twice`);
  const refs = [...sent.lines, ...sent2.lines].map((l) => l.transferReference);
  assert.equal(new Set(refs).size, refs.length);
}

main().catch((error) => { console.error(error); process.exit(1); });

"use strict";
/**
 * Licensed and public-domain series (classics, open-licence comics) can be sold: an editor admin
 * sets a fixed chapter price, chapters 1-5 stay free, NonCommercial licences can't be sold, and the
 * money stays with the platform (there's no creator on Ileotaku to pay). Runs the REAL pricing,
 * unlock and chapter-content routes against an in-memory Firestore.
 */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

/* ---------------------------------------------------------------- pricing rules */
const pricing = loadTs("lib/chapterPricing.ts");
const ch = (n, coinPrice = 0) => ({ chapterNumber: n, coinPrice });
const classic = { isClassic: true, source: "public_domain", authorId: "" };
const open = { source: "open_license", license: "CC BY 4.0", authorId: "" };
assert.equal(pricing.isLicensedWork(classic), true);
assert.equal(pricing.isLicensedWork(open), true);
assert.equal(pricing.isLicensedWork({ source: "creator" }), false);
assert.equal(pricing.chapterPrice(classic, ch(9, 5), null), 0, "unpriced classic stays free");
assert.equal(pricing.chapterPrice({ ...classic, pricingMode: "creator" }, ch(9, 5), null), 0, "imported per-chapter prices never count");
assert.equal(pricing.chapterPrice({ ...classic, pricingMode: "fixed", fixedChapterPrice: 3 }, ch(6), null), 3, "admin fixed price, no author needed");
assert.equal(pricing.chapterPrice({ ...classic, pricingMode: "fixed", fixedChapterPrice: 3 }, ch(5), null), 0, "chapters 1-5 stay free");
assert.equal(pricing.chapterPrice({ ...classic, pricingMode: "fixed", fixedChapterPrice: 16 }, ch(6), null), 0, "over the cap fails free");
assert.equal(pricing.chapterPrice({ ...classic, pricingMode: "fixed", fixedChapterPrice: 2.5 }, ch(6), null), 0, "fractions fail free");
assert.equal(pricing.chapterPrice({ ...open, pricingMode: "fixed", fixedChapterPrice: 4 }, ch(7), null), 4);
for (const license of ["CC BY-NC 4.0", "CC BY-NC-SA 3.0", "CC-BY-NC-ND", "Attribution-NonCommercial 4.0"]) {
  assert.equal(pricing.chapterPrice({ ...open, license, pricingMode: "fixed", fixedChapterPrice: 4 }, ch(7), null), 0, `${license} can't be sold`);
  assert.match(pricing.licensedPricingProblem({ ...open, license }), /doesn't allow selling/);
}
assert.equal(pricing.chapterPrice({ source: "open_license", pricingMode: "fixed", fixedChapterPrice: 4 }, ch(7), null), 0, "no stated licence, no sale");
assert.match(pricing.licensedPricingProblem({ source: "open_license" }), /no stated licence/);
for (const license of ["CC BY 4.0", "CC BY-SA 4.0", "CC0 1.0", "CC BY-ND 4.0"]) assert.equal(pricing.licensedPricingProblem({ ...open, license }), null, license);
assert.equal(pricing.licensedPricingProblem(classic), null, "public domain can be sold");

/* ---------------------------------------------------------------- harness */
function harness(initial) {
  const fake = createFakeFirestore(initial);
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
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
  };
  const globals = { process: { env: { CREATOR_PAYOUTS_ENABLED: "true" } }, Response, Request };
  const load = (file) => loadTs(file, mocks, globals);
  return {
    fake,
    pricingRoute: load("app/api/works/pricing/route.ts"),
    unlock: load("app/api/chapters/unlock/route.ts"),
    content: load("app/api/chapters/content/route.ts"),
  };
}
const post = (uid, body) => new Request("https://test.local/api", { method: "POST", headers: { "x-test-uid": uid, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const get = (url, uid) => new Request("https://test.local" + url, { headers: uid ? { Authorization: `Bearer ${uid}` } : {} });

const reader = { displayName: "Reader", coins: 100, paidCoins: 100, bonusCoins: 0 };
const control = { pricedPaidCoins: 100, paidCoinCostBasisNGN: 437.5, paidCoinNetBasisNGN: 400 };
const creator = { displayName: "Ada", isCreator: true, isVerified: true, verifiedType: "creator", coins: 0, paidCoins: 0, bonusCoins: 0 };

async function main() {
  const h = harness({
    "users/reader": reader,
    "coinWalletControls/reader": control,
    "users/admin": { isAdmin: true, adminType: "super" },
    "users/sub": { isAdmin: true, adminType: "sub" },
    "users/accountant": { isAdmin: true, adminType: "accountant" },
    "users/creator": creator,
    "creatorMonetization/creator": { status: "active" },
    "publishedSeries/classic": { ...classic, format: "prose", title: "Things Fall Apart (sample)" },
    "series/classic/chapters/c1": { chapterNumber: 1, status: "published", content: "one" },
    "series/classic/chapters/c6": { chapterNumber: 6, status: "published", content: "six" },
    "publishedSeries/open": { ...open, title: "Open comic" },
    "series/open/chapters/c6": { chapterNumber: 6, status: "published", images: ["https://x/6.png"] },
    "publishedSeries/nc": { source: "open_license", license: "CC BY-NC 4.0", authorId: "" },
    // A licensed work that somehow has an Ileotaku owner: still admin-priced, still platform revenue.
    "publishedSeries/owned": { isClassic: true, source: "public_domain", authorId: "creator", title: "Owned classic" },
    "series/owned/chapters/o6": { chapterNumber: 6, status: "published", content: "owned six" },
  });

  // Only editor admins price licensed works.
  let res = await h.pricingRoute.POST(post("reader", { workId: "classic", mode: "fixed", price: 4 }));
  assert.equal(res.status, 403);
  res = await h.pricingRoute.POST(post("accountant", { workId: "classic", mode: "fixed", price: 4 }));
  assert.equal(res.status, 403, "accountants don't set prices");
  res = await h.pricingRoute.POST(post("creator", { workId: "owned", mode: "fixed", price: 4 }));
  assert.equal(res.status, 403, "an owner can't price a licensed work");
  assert.match((await res.json()).message, /Only administrators/);
  res = await h.pricingRoute.POST(post("admin", { workId: "classic", mode: "creator" }));
  assert.equal(res.status, 400, "licensed works use fixed or free");
  res = await h.pricingRoute.POST(post("admin", { workId: "nc", mode: "fixed", price: 3 }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).message, /CC BY-NC 4\.0/);
  res = await h.pricingRoute.POST(post("admin", { workId: "nc", mode: "free" }));
  assert.equal(res.status, 200, "a NonCommercial work can still be set free");
  res = await h.pricingRoute.POST(post("admin", { workId: "classic", mode: "fixed", price: 16 }));
  assert.equal(res.status, 400, "0-15 coins");

  res = await h.pricingRoute.POST(post("sub", { workId: "classic", mode: "fixed", price: 4 }));
  assert.equal(res.status, 200, "sub admins can price");
  assert.equal(h.fake.get("publishedSeries/classic").pricingMode, "fixed");
  assert.equal(h.fake.get("publishedSeries/classic").fixedChapterPrice, 4);
  const audit = h.fake.paths("pricingAudit/").map((p) => h.fake.get(p)).find((a) => a.workId === "classic");
  assert.equal(audit.licensed, true);
  assert.equal(audit.price, 4);
  res = await h.pricingRoute.POST(post("admin", { workId: "open", mode: "fixed", price: 2 }));
  assert.equal(res.status, 200);
  res = await h.pricingRoute.POST(post("admin", { workId: "owned", mode: "fixed", price: 5 }));
  assert.equal(res.status, 200);

  // The public index shows the price; the chapter itself is locked until unlocked.
  const index = await (await h.content.GET(get("/api/chapters/content?workId=classic"))).json();
  assert.deepEqual(index.chapters.map((c) => c.coinPrice), [0, 4]);
  res = await h.content.GET(get("/api/chapters/content?workId=classic&chapterId=c6"));
  assert.equal(res.status, 401, "signed out: sign in to unlock");
  res = await h.content.GET(get("/api/chapters/content?workId=classic&chapterId=c6", "reader"));
  assert.equal(res.status, 402, "signed in, not unlocked");
  res = await h.content.GET(get("/api/chapters/content?workId=classic&chapterId=c1"));
  assert.equal(res.status, 200, "chapter 1 is free");
  res = await h.content.GET(get("/api/chapters/content?workId=classic&chapterId=c6", "admin"));
  assert.equal(res.status, 200, "complimentary Platinum reads free");

  // Unlocking charges Purchased Coins; nobody's creator ledger is touched.
  const free = await (await h.unlock.POST(post("reader", { workId: "classic", chapterId: "c1" }))).json();
  assert.equal(free.free, true);
  let out = await (await h.unlock.POST(post("reader", { workId: "classic", chapterId: "c6" }))).json();
  assert.equal(out.success, true, JSON.stringify(out));
  assert.equal(out.balance, 96);
  assert.ok(h.fake.get("users/reader/unlocked/creator:classic:c6"), "prose unlock key");
  res = await h.content.GET(get("/api/chapters/content?workId=classic&chapterId=c6", "reader"));
  assert.equal(res.status, 200, "unlocked reader can read");
  assert.equal((await res.json()).content, "six");
  out = await (await h.unlock.POST(post("reader", { workId: "classic", chapterId: "c6" }))).json();
  assert.equal(out.alreadyUnlocked, true, "retries never double-charge");

  out = await (await h.unlock.POST(post("reader", { workId: "open", chapterId: "c6" }))).json();
  assert.equal(out.success, true, "open-licence comics unlock too: " + JSON.stringify(out));
  assert.equal(out.balance, 94);
  assert.ok(h.fake.get("users/reader/unlocked/c6"), "image chapter unlock key");

  out = await (await h.unlock.POST(post("reader", { workId: "owned", chapterId: "o6" }))).json();
  assert.equal(out.success, true, JSON.stringify(out));
  assert.equal(out.balance, 89);

  const txs = h.fake.paths("users/reader/transactions/").map((p) => h.fake.get(p));
  assert.equal(txs.length, 3);
  for (const t of txs) {
    assert.equal(t.category, "chapter_unlock");
    assert.equal(t.creatorEarningKobo, 0, "licensed revenue stays with the platform");
    assert.equal(t.creatorLedgerEntryId, undefined);
    assert.equal(t.description, "Unlocked a chapter with coins");
  }
  assert.equal(h.fake.paths("creatorBalances/").length, 0, "no creator ledger entries");

  // Setting it free again opens everything.
  res = await h.pricingRoute.POST(post("admin", { workId: "open", mode: "free" }));
  assert.equal(res.status, 200);
  const openIndex = await (await h.content.GET(get("/api/chapters/content?workId=open"))).json();
  assert.deepEqual(openIndex.chapters.map((c) => c.coinPrice), [0]);

  await clientPrices();

  // Wiring the client lock and admin UI depend on.
  const fs = require("node:fs");
  // The book and comic pages show each chapter's price as the server charges it, not its stored price.
  assert.match(fs.readFileSync("components/reader/ProseDetailClient.tsx", "utf8"), /price=\{priceOf\(c\)\}/);
  assert.match(fs.readFileSync("components/manga/MangaDetailClient.tsx", "utf8"), /coinPrice: priceOf\(c\)/);
  assert.match(fs.readFileSync("lib/contentLocking.ts", "utf8"), /isLicensedWork\(series\)/);
  assert.match(fs.readFileSync("components/admin/ApprovedWorkCard.tsx", "utf8"), /licensed-pricing-note/);
  assert.match(fs.readFileSync("firestore.rules", "utf8"), /function licensedSeriesPriced\(seriesId\)/);
  console.log("Licensed pricing tests passed.");
}

/* ---------------------------------------------------------------- what readers see
 * Regression: an admin priced a classic, the header said "First 5 chapters free", but every
 * chapter on the book page still said Free because the list read each chapter's stored price. */
async function clientPrices() {
  const firestoreStub = new Proxy({}, { get: () => () => ({}) });
  const profiles = {
    ada: { isCreator: true, isVerified: true, verifiedType: "creator", monetized: true },
    unmonetised: { isCreator: true, isVerified: true, verifiedType: "creator" },
  };
  const series = {
    classic: { ...classic, pricingMode: "fixed", fixedChapterPrice: 4 },
    unpricedClassic: { ...classic },
    fixedCreator: { source: "creator", authorId: "ada", pricingMode: "fixed", fixedChapterPrice: 7 },
    freeCreator: { source: "creator", authorId: "ada", pricingMode: "free" },
    perChapter: { source: "creator", authorId: "ada" },
    unmonetised: { source: "creator", authorId: "unmonetised", pricingMode: "fixed", fixedChapterPrice: 7 },
  };
  const getUserProfile = async (uid) => profiles[uid] ?? null;
  const common = {
    "firebase/firestore": firestoreStub,
    "./firebase": { auth: {}, db: {} },
    "./analytics": { bumpDailyReads() {}, bumpChapterUnlockCount() {} },
    "./errorLogger": { logError: async () => {} },
    "./notifications": { createNotification: async () => {}, notifySeriesSubscribers: async () => {} },
    "./firestore": { getUserProfile, getUserByHandle: async () => null },
  };
  const ps = loadTs("lib/publishedSeries.ts", common);
  const priceList = async (s) => {
    const priceOf = await ps.chapterPricer(s);
    return [1, 5, 6, 9].map((n) => priceOf({ chapterNumber: n, coinPrice: 3 }));
  };
  assert.deepEqual(await priceList(series.classic), [0, 0, 4, 4], "priced classic: the admin price from chapter 6");
  assert.deepEqual(await priceList(series.unpricedClassic), [0, 0, 0, 0], "unpriced classic: free");
  assert.deepEqual(await priceList(series.fixedCreator), [0, 0, 7, 7], "one price for the series beats each chapter's own");
  assert.deepEqual(await priceList(series.freeCreator), [0, 0, 0, 0]);
  assert.deepEqual(await priceList(series.perChapter), [0, 0, 3, 3], "per-chapter prices");
  assert.deepEqual(await priceList(series.unmonetised), [0, 0, 0, 0], "no monetisation, no charge");

  // The reader's paywall agrees.
  const locking = loadTs("lib/contentLocking.ts", { ...common, "./publishedSeries": { getPublishedSeries: async (id) => series[id] ?? null } });
  const gate = async (id, index, stored = 3) => (await locking.getLockConfig(id, index, "creator", { isPlatinum: false }, stored)).coinPrice ?? 0;
  assert.equal(await gate("classic", 5), 4);
  assert.equal(await gate("classic", 4), 0);
  assert.equal(await gate("fixedCreator", 8), 7, "reader gate uses the series price");
  assert.equal(await gate("freeCreator", 8), 0, "a free series never asks for coins");
  assert.equal(await gate("perChapter", 8), 3);
}

main().catch((error) => { console.error(error); process.exit(1); });

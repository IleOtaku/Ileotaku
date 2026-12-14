#!/usr/bin/env node
"use strict";
/**
 * ÍléOtaku Ads money rules, run against the real modules with an in-memory Firestore:
 * rate card + VAT, campaign validation, review, serving eligibility, signed viewable-impression
 * and click events (dedupe, viewer binding, frequency caps), spend vs budget and daily limit,
 * admin credit/refund, and Paystack ad_funding settlement.
 */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const GENRES = ["Action", "Comedy", "Fantasy", "Romance"];
const IMG = "https://res.cloudinary.com/demo/image/upload/v1/ads/x.jpg";
const creative = (over = {}) => ({ brandName: "Jollof Hub", headline: "Best jollof in Lagos", body: "Order now", imageUrl: IMG, ctaLabel: "Shop now", destinationUrl: "https://jollof.example.com/menu", ...over });

const config = loadTs("lib/adsConfig.ts", { "./utils": { GENRES } });

function harness() {
  const fake = createFakeFirestore({ "users/adv": { displayName: "Adv" }, "users/buyer": { coins: 0 } });
  const firebaseAdmin = { HttpError, adminDb: () => fake.db };
  const mocks = {
    "firebase-admin/firestore": { FieldValue },
    "./firebaseAdmin": firebaseAdmin,
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "./utils": { GENRES },
    "@/lib/utils": { GENRES },
  };
  const env = { ADS_TEST_SECRET: "1", PAYSTACK_SECRET_KEY: "sk_test" };
  const ads = loadTs("lib/server/adCampaigns.ts", mocks, { process: { env } });
  return { fake, ads, mocks, env };
}
const req = (ip) => new Request("https://t.local/api/ads/serve", { headers: { "x-forwarded-for": ip, "user-agent": "test" } });

(async () => {
  /* ---------------------------------------------------------- pricing */
  assert.equal(config.unitCostKobo({ pricingModel: "cpm", rateKobo: config.AD_RATES.awareness.rateKobo }), 100, "₦1,000 CPM = ₦1 per impression");
  assert.equal(config.unitCostKobo({ pricingModel: "cpc", rateKobo: config.AD_RATES.traffic.rateKobo }), 8000);
  same(config.adCheckout(500000), { budgetKobo: 500000, vatKobo: 37500, totalKobo: 537500 }, "₦5,000 + 7.5% VAT");
  assert.equal(config.adCheckout(500100).totalKobo % 100, 0, "checkout is always whole naira");
  assert.ok(config.topUpProblem(400000), "below minimum");
  assert.ok(config.topUpProblem(500050), "not whole naira");
  assert.equal(config.topUpProblem(1000000), null);
  same(config.estimateResults("awareness", 2000000).impressions, 20000);
  same(config.estimateResults("traffic", 800000).clicks, 100);

  /* ------------------------------------------------------- validation */
  for (const bad of ["http://x.com", "javascript:alert(1)", "https://user:pw@x.com", "https://localhost", "ftp://x.com"]) {
    assert.ok(config.destinationProblem(bad), "refuse " + bad);
  }
  assert.match(config.parseCreative(creative({ imageUrl: "https://evil.example.com/x.jpg" }), "a").problem, /image/);
  const parsed = config.parseCampaignInput({ name: "  Dec  sale ", objective: "traffic", placements: ["feed", "nope"], genres: ["Action", "Hacking"], creatives: [creative(), creative(), creative(), creative()] }, true);
  same(parsed.input.placements, ["feed"]);
  same(parsed.input.genres, ["Action"]);
  assert.equal(parsed.input.creatives.length, 3, "at most 3 creatives");
  assert.equal(parsed.input.name, "Dec sale");
  assert.match(config.parseCampaignInput({ name: "x", placements: ["feed"], dailyCapKobo: 5000 }, false).problem, /daily limit/);

  /* --------------------------------------------- lifecycle + serving */
  const { fake, ads, mocks, env } = harness();
  const db = fake.db;
  const c = await ads.createCampaign(db, "adv", "Adv", { name: "Launch", objective: "awareness", placements: ["feed", "reader"], creatives: [creative()] });
  assert.equal(c.status, "draft");
  assert.equal(c.rateKobo, 100000, "rate locked in at creation");
  await assert.rejects(ads.adminAction(db, "admin", c.id, "approve", ""), /isn't waiting/);
  await ads.ownerAction(db, c.id, "adv", "submit");
  await assert.rejects(ads.adminAction(db, "adv", c.id, "approve", ""), /Another admin/, "no approving your own ad");
  await assert.rejects(ads.adminAction(db, "admin", c.id, "reject", ""), /what to change/);
  await ads.adminAction(db, "admin", c.id, "approve", "");
  assert.equal(fake.get(`adCampaigns/${c.id}`).status, "active");

  ads.resetAdCache();
  assert.equal(await ads.serveAd(db, { placement: "feed", genres: [], viewer: "a:1", viewerUid: null }), null, "no budget, no ad");

  // Bank-transfer credit by a super admin (route enforces the role); same reference twice is refused.
  await ads.adminAction(db, "admin", c.id, "credit", "Invoice 12", 500000, "GTB-123");
  await assert.rejects(ads.adminAction(db, "admin", c.id, "credit", "", 500000, "GTB-123"), /already recorded/);
  assert.equal(fake.get(`adCampaigns/${c.id}`).budgetKobo, 500000);

  ads.resetAdCache();
  assert.equal(await ads.serveAd(db, { placement: "home", genres: [], viewer: "a:1", viewerUid: null }), null, "not booked on home");
  assert.equal(await ads.serveAd(db, { placement: "feed", genres: [], viewer: "u:adv", viewerUid: "adv" }), null, "advertiser isn't served their own ad");
  const viewer = ads.viewerKey(null, req("1.2.3.4"));
  assert.match(viewer, /^a:/);
  assert.ok(!viewer.includes("1.2.3.4"), "addresses are hashed, never stored");
  const served = await ads.serveAd(db, { placement: "feed", genres: [], viewer, viewerUid: null });
  assert.equal(served.campaignId, c.id);
  assert.equal(served.creative.headline, "Best jollof in Lagos");

  /* ----------------------------------------------------------- events */
  await assert.rejects(ads.recordAdEvent(db, served.token.slice(0, -2) + "xx", "impression", viewer), /Invalid ad/, "forged token");
  same(await ads.recordAdEvent(db, served.token, "impression", "a:someone-else"), { counted: false, reason: "viewer" }, "token bound to its viewer");
  same(await ads.recordAdEvent(db, served.token, "click", viewer), { counted: false, reason: "no_impression", destinationUrl: "https://jollof.example.com/menu" }, "click needs a viewable impression first");
  same(await ads.recordAdEvent(db, served.token, "impression", viewer), { counted: true });
  same(await ads.recordAdEvent(db, served.token, "impression", viewer), { counted: false, reason: "duplicate" });
  const late = await ads.serveAd(db, { placement: "feed", genres: [], viewer, viewerUid: null });
  same(await ads.recordAdEvent(db, late.token, "impression", viewer, Date.now() + 16 * 60_000), { counted: false, reason: "expired" });
  let camp = fake.get(`adCampaigns/${c.id}`);
  assert.equal(camp.impressions, 1);
  assert.equal(camp.spentKobo, 100, "₦1 per viewable impression");
  const click = await ads.recordAdEvent(db, served.token, "click", viewer);
  assert.equal(click.counted, true);
  assert.equal((await ads.recordAdEvent(db, served.token, "click", viewer)).reason, "duplicate");
  camp = fake.get(`adCampaigns/${c.id}`);
  assert.equal(camp.clicks, 1);
  assert.equal(camp.spentKobo, 100, "clicks are free on awareness");
  const day = config.adDayKey();
  const daily = fake.get(`adCampaigns/${c.id}/daily/${day}`);
  same([daily.impressions, daily.clicks, daily.spendKobo, daily.byPlacement.feed.impressions, daily.byCreative.a.clicks], [1, 1, 100, 1, 1]);

  // Frequency cap: 3 charged impressions per viewer per campaign per day.
  for (let i = 0; i < 2; i++) {
    const s = await ads.serveAd(db, { placement: "feed", genres: [], viewer, viewerUid: null });
    assert.equal((await ads.recordAdEvent(db, s.token, "impression", viewer)).counted, true);
  }
  assert.equal(await ads.serveAd(db, { placement: "feed", genres: [], viewer, viewerUid: null }), null, "capped viewer isn't served");
  assert.equal((await ads.recordAdEvent(db, late.token, "impression", viewer)).reason, "frequency", "and isn't charged");
  assert.equal(fake.get(`adCampaigns/${c.id}`).impressions, 3);

  // Genre targeting.
  const g = await ads.createCampaign(db, "adv", "Adv", { name: "Romance books", objective: "awareness", placements: ["reader"], genres: ["Romance"], creatives: [creative()] });
  await ads.ownerAction(db, g.id, "adv", "submit");
  await ads.adminAction(db, "admin", g.id, "approve", "");
  await ads.adminAction(db, "admin", g.id, "credit", "", 500000, "GTB-200");
  ads.resetAdCache();
  for (let i = 0; i < 6; i++) {
    const s = await ads.serveAd(db, { placement: "reader", genres: ["Action"], viewer: "a:g" + i, viewerUid: null });
    assert.notEqual(s?.campaignId, g.id, "Romance-targeted ad stays off Action books");
  }
  const rom = await ads.serveAd(db, { placement: "reader", genres: ["Romance"], viewer: "a:r", viewerUid: null }, () => 0);
  assert.equal(rom.campaignId, g.id);

  /* ------------------------------------- CPC, daily limit, exhaustion */
  const t = await ads.createCampaign(db, "adv", "Adv", { name: "Clicks", objective: "traffic", placements: ["home"], dailyCapKobo: 100000, creatives: [creative()] });
  assert.equal(t.pricingModel, "cpc");
  await ads.ownerAction(db, t.id, "adv", "submit");
  await ads.adminAction(db, "admin", t.id, "approve", "");
  await ads.adminAction(db, "admin", t.id, "credit", "", 500000, "GTB-300");
  ads.resetAdCache();
  let charged = 0;
  for (let i = 0; i < 20; i++) {
    const v = "a:t" + i;
    const s = await ads.serveAd(db, { placement: "home", genres: [], viewer: v, viewerUid: null });
    if (!s) break;
    await ads.recordAdEvent(db, s.token, "impression", v);
    const r = await ads.recordAdEvent(db, s.token, "click", v);
    if (r.counted) charged++;
  }
  camp = fake.get(`adCampaigns/${t.id}`);
  assert.equal(camp.spentKobo, 96000, "12 clicks × ₦80 fit under the ₦1,000 daily limit");
  assert.ok(camp.spentKobo <= 100000);
  assert.equal(camp.impressions, 12, "impressions free on CPC but counted");
  const report = await ads.campaignReport(db, t.id, "adv");
  assert.equal(report.delivery, "Daily limit reached");
  await assert.rejects(ads.campaignReport(db, t.id, "someone"), /not found/, "only the owner sees results");

  // Editing what people see sends an approved campaign back to review.
  const edited = await ads.updateCampaign(db, t.id, "adv", { ...report.campaign, creatives: [creative({ headline: "New headline" })] });
  assert.equal(edited.status, "in_review");
  await assert.rejects(ads.updateCampaign(db, t.id, "adv", { ...report.campaign, objective: "awareness" }), /can't change its goal/);

  // Refund: ends the campaign and books the unspent budget as returned.
  await ads.adminAction(db, "admin", t.id, "refund", "Customer asked");
  camp = fake.get(`adCampaigns/${t.id}`);
  same([camp.status, camp.refundedKobo], ["ended", 500000 - 96000]);
  assert.equal(config.remainingKobo(camp), 0);
  const money = await ads.adMoneySummary(db);
  same([money.fundedKobo, money.refundedKobo, money.unspentKobo], [1500000, 404000, 1500000 - money.spentKobo - 404000]);

  /* -------------------------------------------- Paystack ad_funding */
  let verify;
  const settleMocks = {
    ...mocks,
    "@/lib/catalog": { COIN_PACKS: [], PLATINUM_PLANS: [], WHITE_VERIFICATION_DAYS: 30, WHITE_VERIFICATION_PRICE_NGN: 2500 },
  };
  const settle = loadTs("lib/server/settlePaystackCharge.ts", settleMocks, {
    process: { env }, fetch: async () => ({ ok: true, json: async () => ({ data: verify }) }),
  });
  const d = await ads.createCampaign(db, "buyer", "Buyer", { name: "Paid", placements: ["feed"], creatives: [creative()] });
  verify = { status: "success", amount: 537500, currency: "NGN", metadata: { uid: "buyer", type: "ad_funding", campaignId: d.id, budgetKobo: 500000 } };
  await settle.settlePaystackReference("buyer", "ileotaku_ad_0001");
  assert.equal(fake.get(`adCampaigns/${d.id}`).budgetKobo, 500000, "budget excludes VAT");
  same(fake.get(`adCampaigns/${d.id}/funding/ileotaku_ad_0001`).vatKobo, 37500);
  const charge = fake.get("paystackCharges/ileotaku_ad_0001");
  same([charge.kind, charge.vatKobo, charge.amountNGN], ["ad_funding", 37500, 5375]);
  assert.equal((await settle.settlePaystackReference("buyer", "ileotaku_ad_0001")).alreadySettled, true);
  assert.equal(fake.get(`adCampaigns/${d.id}`).budgetKobo, 500000, "a retried webhook can't add budget twice");
  verify = { ...verify, amount: 500000 };
  await assert.rejects(settle.settlePaystackReference("buyer", "ileotaku_ad_0002"), /does not match/, "VAT must be paid");
  verify = { ...verify, amount: 537500, metadata: { ...verify.metadata, uid: "buyer", campaignId: c.id } };
  await settle.settlePaystackReference("buyer", "ileotaku_ad_0003");
  assert.equal(fake.get(`adCampaigns/${c.id}`).budgetKobo, 500000, "can't fund someone else's campaign");
  const ledger = fake.paths("users/buyer/transactions/").map((p) => fake.get(p)).find((x) => x.paystackRef === "ileotaku_ad_0003");
  same([ledger.category, ledger.adFundingApplied], ["ads", false], "recorded for refund instead");

  console.log("in-house ads: all checks passed");
})().catch((e) => { console.error(e); process.exitCode = 1; });

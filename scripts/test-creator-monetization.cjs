"use strict";
// Creator monetisation, offline: the eligibility policy, the fail-free pricing rule (fixed book
// prices included), forged profile flags ignored by the server, and the wiring of every earning
// path and the audience counter.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const m = loadTs("lib/monetization.ts");
const pricing = loadTs("lib/chapterPricing.ts");

const DAY = 86_400_000;
const now = Date.parse("2026-12-07T12:00:00Z");
const creator = { isCreator: true, isVerified: true, verifiedType: "creator" };
const ready = { createdAt: new Date(now - 45 * DAY).toISOString(), followers: 120, audience: 150 };

// Eligibility: every check must pass; progress is reported for the counted ones.
let r = m.evaluateMonetization(creator, ready, null, now);
assert.equal(r.eligible, true);
assert.equal(r.active, false, "eligible isn't active until the creator turns it on");
for (const [patch, id] of [
  [{ followers: 99 }, "followers"], [{ audience: 99 }, "audience"],
  [{ createdAt: new Date(now - 29 * DAY).toISOString() }, "age"],
]) {
  r = m.evaluateMonetization(creator, { ...ready, ...patch }, null, now);
  assert.equal(r.eligible, false, id);
  assert.equal(r.checks.find((c) => c.id === id).met, false);
}
assert.equal(JSON.stringify(m.evaluateMonetization(creator, { ...ready, followers: 40 }, null, now).checks.find((c) => c.id === "followers").progress), JSON.stringify({ have: 40, need: 100 }));
assert.equal(m.evaluateMonetization({ ...creator, verifiedType: "white" }, ready, null, now).eligible, false, "paid white verification doesn't count");
assert.equal(m.evaluateMonetization({ ...creator, isBanned: true }, ready, null, now).eligible, false);
assert.equal(m.evaluateMonetization({ ...creator, suspendedUntil: new Date(now + DAY).toISOString() }, ready, null, now).eligible, false);
assert.equal(m.evaluateMonetization({ isVerified: true, verifiedType: "creator" }, ready, null, now).eligible, false, "reader accounts can't");
r = m.evaluateMonetization(creator, ready, { status: "revoked" }, now);
assert.equal(r.eligible, false, "a paused creator can't turn it back on themselves");
assert.equal(r.revoked, true);

// Active = record says so (never the profile's own flag), and still a creator in good standing.
assert.equal(m.monetizationActive(m.withMonetizationRecord({ ...creator, monetized: true }, null)), false, "a forged profile flag is ignored");
assert.equal(m.monetizationActive(m.withMonetizationRecord(creator, { status: "active" })), true);
assert.equal(m.monetizationActive(m.withMonetizationRecord({ ...creator, isBanned: true }, { status: "active" })), false);
assert.equal(m.monetizationActive(m.withMonetizationRecord({ ...creator, creatorAccessRevoked: true }, { status: "active" })), false);
assert.equal(m.monetizationActive({ isAdmin: true }), true, "staff are never gated");

// Pricing fails free: no monetisation → every chapter free, including under a fixed book price.
const on = m.withMonetizationRecord(creator, { status: "active" });
const off = m.withMonetizationRecord(creator, null);
const ch = (n, coinPrice = 0) => ({ chapterNumber: n, coinPrice });
assert.equal(pricing.chapterPrice({ pricingMode: "creator" }, ch(6, 8), on), 8);
assert.equal(pricing.chapterPrice({ pricingMode: "creator" }, ch(6, 8), off), 0);
assert.equal(pricing.chapterPrice({ pricingMode: "fixed", fixedChapterPrice: 10 }, ch(6), on), 10);
assert.equal(pricing.chapterPrice({ pricingMode: "fixed", fixedChapterPrice: 10 }, ch(6), off), 0, "the old fixed-price bypass is closed");
assert.equal(pricing.chapterPrice({ pricingMode: "fixed", fixedChapterPrice: 10 }, ch(5), on), 0, "chapters 1-5 always free");
assert.equal(pricing.chapterPrice({ pricingMode: "fixed", fixedChapterPrice: 16 }, ch(6), on), 0);
assert.equal(pricing.chapterPrice({ pricingMode: "free" }, ch(9, 5), on), 0);
assert.equal(pricing.chapterPrice({ source: "public_domain" }, ch(9, 5), on), 0);
assert.equal(pricing.canPriceChapters(m.withMonetizationRecord({ isCreator: true, isVerified: true, verifiedType: "white" }, { status: "active" })), false, "needs the creator badge too");

// Wiring: every money path reads the server record; the audience is counted by the server.
const read = (p) => fs.readFileSync(p, "utf8");
for (const f of ["app/api/chapters/unlock/route.ts", "app/api/chapters/content/route.ts", "app/api/tip-creator/route.ts", "app/api/coins/store/route.ts", "lib/server/platinumPool.ts", "app/api/works/pricing/route.ts"]) {
  assert.match(read(f), /profileWithMonetization\(/, f + " reads the monetisation record");
}
assert.match(read("app/api/chapters/unlock/route.ts"), /chapterPrice\(work, chapter, author\)/);
assert.match(read("lib/server/creatorLedger.ts"), /return monetizationActive\(/);
assert.match(read("app/api/works/pricing/route.ts"), /Turn on creator monetisation/);
assert.match(read("app/api/chapters/content/route.ts"), /countAudience\(db, authorId, uid, "chapter"\)/);
assert.match(read("app/api/animation/watch/route.ts"), /countAudience\(db, authorId, caller\.uid, "episode"\)/);
assert.match(read("app/api/feed/engage/route.ts"), /countAudience\(db, audienceOf, caller\.uid, "video"\)/);
const self = read("app/api/creator/monetization/route.ts");
assert.match(self, /body\.agree !== true/);
assert.match(self, /if \(!status\.eligible\)/);
assert.match(read("app/api/admin/monetization/route.ts"), /authenticate\(request, "super"\)/);
const rules = read("firestore.rules");
assert.match(rules, /p\.get\('monetized', false\) == false/, "new profiles can't start monetised");
assert.match(rules, /request\.resource\.data\.get\('monetized', false\) == resource\.data\.get\('monetized', false\)/, "no client, admin or not, can flip it");
assert.doesNotMatch(rules, /match \/creatorMonetization/, "the record is server-only (default deny)");
assert.match(read("components/monetisation/TipCreatorButton.tsx"), /useCreatorCanEarn/);
assert.match(read("app/creator-agreement/page.tsx"), /MONETIZATION_MIN_FOLLOWERS/);

console.log("Creator monetisation: thresholds, fail-free pricing (fixed prices included), server-only status, audience counting and every earning path gated.");

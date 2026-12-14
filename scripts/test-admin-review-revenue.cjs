"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const ts = require("typescript");
const src = fs.readFileSync("lib/server/revenue.ts", "utf8");
const js = ts.transpileModule(src, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
}}).outputText;
const mod = new Module("revenue-tests", module);
mod.filename = "revenue-tests.js";
mod.paths = module.paths;
mod._compile(js, mod.filename);
const { aggregateVerifiedRevenue } = mod.exports;
const now = new Date("2026-10-10T00:30:00.000Z");
const tx = (ref, date, amount, category = "coins") => ({
  paystackRef: ref, createdAt: date, amountNGN: amount,
  category, type: "purchase", serverVerified: true,
});
const report = aggregateVerifiedRevenue([
  tx("sale1", "2026-10-10T00:01:01.000Z", 1500, "coins"),
  tx("sale1", "2026-10-10T00:01:01.000Z", 1500, "coins"), // duplicate
  tx("sale2", "2026-10-09T22:30:00.000Z", 7500, "platinum"),
  tx("sale3", "2026-10-02T12:00:00.000Z", 1000, "verification"),
  tx("sale4", "2026-09-27T23:59:59.000Z", 500, "coins"),
  { ...tx("fake", "2026-10-10T10:00:00.000Z", 900000), serverVerified: false },
  { ...tx("gift", "2026-10-10T12:00:00.000Z", 200), type: "reward" },
  { ...tx("invalid", "2026-10-10T12:00:00.000Z", -200) },
  { ...tx("zero", "2026-10-10T12:00:00.000Z", 0) },
], now);
assert.equal(report.days.length, 7);
assert.equal(report.days[6].date, "2026-10-10");
assert.equal(report.days[6].coinsNGN, 1500);
assert.equal(report.days[5].platinumNGN, 7500);
assert.equal(report.thisMonthNGN, 10000);
assert.equal(report.lastMonthNGN, 500);
assert.equal(report.allTimeNGN, 10500);
assert.equal(report.otherNGN, 1000);
assert.equal(report.transactionCount, 4);
// Refunds come off the payment they refund: fully refunded counts as nothing, partial nets down.
const { refundsByReference } = mod.exports;
const refunds = refundsByReference(
  [{ transactionReference: "sale1", amountKobo: 150000, status: "processed" },
   { transactionReference: "sale2", amountKobo: 250000, status: "processed" },
   { transactionReference: "sale3", amountKobo: 100000, status: "pending" }],
  [{ transactionReference: "sale4", amountKobo: 50000 }],
);
const net = aggregateVerifiedRevenue([
  tx("sale1", "2026-10-10T00:01:01.000Z", 1500, "coins"),
  tx("sale2", "2026-10-09T22:30:00.000Z", 7500, "platinum"),
  tx("sale3", "2026-10-02T12:00:00.000Z", 1000, "verification"),
  tx("sale4", "2026-09-27T23:59:59.000Z", 500, "coins"),
], now, refunds);
assert.equal(net.days[6].coinsNGN, 0, "refunded sale leaves the chart");
assert.equal(net.days[5].platinumNGN, 5000);
assert.equal(net.thisMonthNGN, 6000, "pending refunds are not taken off yet");
assert.equal(net.lastMonthNGN, 0, "lost dispute comes off too");
assert.equal(net.allTimeNGN, 6000);
assert.equal(net.refundedNGN, 4500);
assert.equal(net.transactionCount, 2);
const srcSeed = fs.readFileSync("scripts/seed-admin.js", "utf8");
assert.match(srcSeed, /process.env.ILEOTAKU_ADMIN_INITIAL_PASSWORD/);
assert.doesNotMatch(srcSeed, /const ADMIN_PASSWORD\s*=\s*"/);
assert.doesNotMatch(srcSeed, /password: ADMIN_PASSWORD,\s*displayName: ADMIN_DISPLAY_NAME,\s*emailVerified: true,\s*\}\);\s*\} catch/);
const editor = fs.readFileSync("components/creator/ChapterWorkspace.tsx", "utf8");
assert.match(editor, /\["published", "pending", "rejected"\]/);
assert.match(editor, /selected.status === "published" \? getSeriesChapters/);
assert.match(editor, /publish && work\?\.status !== "published"/);
const adminReview = fs.readFileSync("components/admin/PendingWorkCard.tsx", "utf8");
assert.match(adminReview, /getChapterDrafts\(work.id, \{ strict: true \}\)/);
assert.match(adminReview, /hasReviewedSample/);
console.log("Verified revenue, admin password safety and review chapter contracts passed.");

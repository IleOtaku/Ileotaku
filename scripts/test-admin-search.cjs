"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const ts = require("typescript");

// Execute the actual production search helper rather than reimplementing it
// in the test. Searches must tolerate accents/case and split words across fields.
const source = fs.readFileSync("lib/adminSearch.ts", "utf8");
const js = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const mod = new Module("admin-search-test", module);
mod.filename = "admin-search-test.js";
mod.paths = module.paths;
mod._compile(js, mod.filename);
const { matchesAdminSearch: match } = mod.exports;

assert.equal(match("", "My Book"), true);
assert.equal(match("   ", "My Book"), true);
assert.equal(match("six colors", "SIX", "Colors: Awakening"), true);
assert.equal(match("zane dad", "Zane Dagonet", "Dad's novel"), true);
assert.equal(match("ileotaku", "ÍléOtaku"), true);
assert.equal(match("  PEPPER   carrot  ", "Pepper & Carrot"), true);
assert.equal(match("issue 23", "Issue", 23), true);
assert.equal(match("ep 3", "EP", 3), true);
assert.equal(match("isaac original", ["African", "Original"], "Isaac Gold"), true);
assert.equal(match("missing word", "My Book", "Isaac"), false);
assert.equal(match("some title", null, undefined, "SOME title"), true);
assert.equal(match("AB-42", "ab-42"), true);

const works = fs.readFileSync("components/admin/AdminWorksTab.tsx", "utf8");
const animation = fs.readFileSync("components/admin/AdminAnimationReview.tsx", "utf8");
const feed = fs.readFileSync("components/admin/AdminFeedTab.tsx", "utf8");
const admin = fs.readFileSync("lib/admin.ts", "utf8");
const feedLib = fs.readFileSync("lib/creatorFeed.ts", "utf8");
const animationReview = fs.readFileSync("app/api/animation/review/route.ts", "utf8");

for (const [label, body] of [["works", works], ["animation", animation], ["feed", feed]]) {
  assert.match(body, /<AdminSearchField/, label + " missing search UI");
  assert.match(body, /matchesAdminSearch\(/, label + " missing matching logic");
  assert.match(body, /onChange=\{setSearch\}/, label + " missing controlled input");
}
assert.match(works, /filteredSeries\.map/);
assert.match(works, /filteredWorks\.map/);
assert.match(works, /authorLookup\.get\(w\.creatorId\)/);
assert.match(works, /s\.registrationNumber/);
assert.match(admin, /startAfter\(cursor\)/);
assert.match(admin, /orderBy\(documentId\(\)\)/);
assert.doesNotMatch(admin.slice(admin.indexOf("export async function getApprovedSeriesForAdmin"), admin.indexOf("/** Suspend/Restore")), /getAllPublishedSeries\(300/);
assert.match(feed, /getAllPostsForAdmin\(0\)/);
assert.match(feed, /p\.hashtags/);
assert.match(feed, /mediaFilter !== "all"/);
assert.match(feed, /boostFilter === "boosted"/);
assert.match(feedLib, /Passing 0 is reserved for the admin/);
assert.match(animation, /filteredReports\.map/);
assert.match(animation, /filteredEpisodes\.map/);
assert.match(animation, /filteredSeries\.map/);
assert.match(animationReview, /seriesTitle: parentTitles\.get/);
console.log("Admin works, animation and feed searches plus full-catalog pagination verified.");

"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const ts = require("typescript");

const source = fs.readFileSync("lib/chapterIndexAccess.ts", "utf8");
const javascript = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.CommonJS,
}}).outputText;
const instance = new Module("chapter-index-auth-policy", module);
instance.filename = "chapter-index-auth-policy.js";
instance.paths = module.paths;
instance._compile(javascript, instance.filename);
const { shouldCheckViewerToken } = instance.exports;

assert.equal(shouldCheckViewerToken(null, undefined), false, "public index must not depend on sign-in");
assert.equal(shouldCheckViewerToken(null, "PG"), false);
assert.equal(shouldCheckViewerToken(null, "R"), true, "adult metadata must enforce the age gate");
assert.equal(shouldCheckViewerToken("chapterDoc123", undefined), true, "full chapter requests must check supplied identity");
assert.equal(shouldCheckViewerToken("chapterDoc123", "R"), true);

// Contract checks catch accidental bypass of the server's age gate or paid-content check.
const route = fs.readFileSync("app/api/chapters/content/route.ts", "utf8");
assert.match(route, /shouldCheckViewerToken\(chapterId, work\.ageRating\)/);
assert.match(route, /work\.ageRating === "R"/);
assert.match(route, /if \(!isFree\)/);
assert.match(route, /coinPrice: chapterPrice\(work, c, indexAuthor\)/, "listed prices are the prices charged");
assert.match(route, /if \(!uid\) throw new HttpError\(401/);
const client = fs.readFileSync("lib/publishedSeries.ts", "utf8");
assert.match(client, /let response = await fetch\(url, \{ cache: "no-store" \}\)/);
assert.match(client, /response\.status === 403 && auth\.currentUser/);
console.log("Chapter-list anonymous access, R-rated authentication, and paid-content protection contracts passed.");

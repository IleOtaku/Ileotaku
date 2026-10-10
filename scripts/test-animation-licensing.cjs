"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const ts = require("typescript");
process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = "ileotaku-test";
const source = fs.readFileSync("lib/animationCatalog.ts", "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
}}).outputText;
const mod = new Module("animation-catalog-safety", module);
mod.filename = "animation-catalog-safety.js";
mod.paths = module.paths;
mod._compile(compiled, mod.filename);
const { verifyRightsInput, validateEvidenceUrl, validateMediaUrl, idIsSafe } = mod.exports;
for(const value of ["original","licensed","cc-by","cc-by-sa","public-domain"])
  assert.equal(verifyRightsInput(value), true);
for(const value of ["stolen","unlicensed","unknown",null,"copyrighted"])
  assert.equal(verifyRightsInput(value), false);
assert.equal(validateEvidenceUrl("https://studio.blender.org/projects/spring/pages/about/"), true);
assert.equal(validateEvidenceUrl("javascript:alert(1)"), false);
assert.equal(validateEvidenceUrl("http://localhost/private"), false);
assert.equal(validateMediaUrl("https://res.cloudinary.com/ileotaku-test/video/upload/v1/animations/user/show/clip.mp4"), true);
assert.equal(validateMediaUrl("https://piracy.example/attack-on-titan.mp4"), false);
assert.equal(validateMediaUrl("https://res.cloudinary.com/another-cloud/video/upload/x.mp4"), false);
assert.equal(validateMediaUrl("https://res.cloudinary.com/ileotaku-test/image/upload/thing.jpg"), false);
assert.equal(idIsSafe("../private"), false);
assert.equal(idIsSafe("approved-series-123"), true);

const api = fs.readFileSync("app/api/animation/route.ts","utf8");
const ep = fs.readFileSync("app/api/animation/episodes/route.ts","utf8");
const review = fs.readFileSync("app/api/animation/review/route.ts","utf8");
assert.match(api, /status: "pending"/);
assert.match(api, /rightsAccepted !== true/);
assert.match(ep, /status: "pending"/);
assert.match(ep, /verifiedCloudinaryAsset/);
assert.match(ep, /coins: 0/);
assert.match(review, /authenticate\(request\)/);
assert.match(review, /adminRole|assertModerator/);
assert.match(review, /tx\.create\(audit/);
const importScript = fs.readFileSync("scripts/import-open-animation.js","utf8");
assert.match(importScript, /if \(APPLY && !CONFIRM\)/);
assert.match(importScript, /CC BY 4\.0/);
assert.match(importScript, /LICENSE_BASE/);
console.log("Animation license, rights, upload allowlist, moderation and importer contracts passed.");

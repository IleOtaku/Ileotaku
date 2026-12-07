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

// ÍléOtaku Screen helpers: streams, thumbnails, markers, subtitles, artwork.
{
  const { episodePlayback, episodeThumbnail, cloudinaryVideoPublicId, cleanIntro, cleanGenres, cleanSubtitles, validateArtworkUrl, validateSubtitleUrl } = mod.exports;
  const up = "https://res.cloudinary.com/ileotaku-test/video/upload/v17/animations/u1/s1/ep-one.mp4";
  assert.equal(cloudinaryVideoPublicId(up), "animations/u1/s1/ep-one");
  assert.deepEqual(episodePlayback({ videoUrl: up }), {
    hls: "https://res.cloudinary.com/ileotaku-test/video/upload/sp_auto/animations/u1/s1/ep-one.m3u8",
    file: "https://res.cloudinary.com/ileotaku-test/video/upload/q_auto/animations/u1/s1/ep-one.mp4",
  });
  assert.deepEqual(episodePlayback({ videoUrl: "https://upload.wikimedia.org/a/b/Spring.webm" }), { hls: null, file: "https://upload.wikimedia.org/a/b/Spring.webm" });
  assert.equal(episodePlayback({ videoUrl: "" }), null, "link-only episodes have no stream");
  assert.match(episodeThumbnail({ videoUrl: up, posterUrl: "" }), /\/video\/upload\/so_6,w_640,h_360,c_fill,q_auto\/animations\/u1\/s1\/ep-one\.jpg$/);
  assert.equal(episodeThumbnail({ videoUrl: "", posterUrl: "" }, "art.jpg"), "art.jpg");
  assert.deepEqual(cleanIntro("5", "95.25"), { introStart: 5, introEnd: 95.3 });
  assert.equal(cleanIntro(90, 30), null);
  assert.equal(cleanIntro(0, 600), null, "an intro over 4 minutes is refused");
  assert.deepEqual(cleanGenres(["Action", "Action", "Hacking", "Drama", "Comedy", "Fantasy", "Horror"]), ["Action", "Drama", "Comedy", "Fantasy"]);
  const vtt = "https://res.cloudinary.com/ileotaku-test/raw/upload/v1/animations/u/s/subtitles/yo-1.vtt";
  assert.equal(validateSubtitleUrl(vtt), true);
  assert.equal(validateSubtitleUrl("https://evil.example/x.vtt"), false);
  assert.deepEqual(cleanSubtitles([{ lang: "yo", url: vtt, label: "spoof" }, { lang: "yo", url: vtt }, { lang: "xx", url: vtt }]), [{ lang: "yo", label: "Yorùbá", url: vtt }]);
  assert.equal(validateArtworkUrl("https://res.cloudinary.com/ileotaku-test/image/upload/v1/a.jpg"), true);
  assert.equal(validateArtworkUrl("https://res.cloudinary.com/other/image/upload/v1/a.jpg"), false);
  const watch = fs.readFileSync("app/api/animation/watch/route.ts", "utf8");
  assert.match(watch, /plays: FieldValue\.increment\(1\)/, "popular rail counts distinct plays");
  assert.match(watch, /if \(!creatorSeries \|\| authorId === caller\.uid\)/, "only creator series earn receipts");
  assert.match(review, /episodeCount: FieldValue\.delete\(\)/);
  console.log("Screen streaming URLs, thumbnails, intro markers, subtitles and artwork validation passed.");
}

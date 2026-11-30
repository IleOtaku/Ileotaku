"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const ts = require("typescript");
function load(path) {
  const compiled = ts.transpileModule(fs.readFileSync(path, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = new Module(path, module); mod.filename = path; mod.paths = module.paths; mod._compile(compiled, path); return mod.exports;
}
const { evaluateVerificationEligibility: evaluate, validateVerificationSubmission: validate } = load("lib/verificationPolicy.ts");
const now = Date.parse("2026-10-16T12:00:00Z");
const profile = { isCreator: true, handle: "artist_isaac", photoURL: "https://example.com/avatar.png", bio: "I draw original characters and tell stories." };
const evidence = { createdAt: "2026-09-01T12:00:00Z", emailVerified: true, publicPosts: 3, activeDays: 2, publishedWorks: 0 };
assert.equal(evaluate(profile, evidence, null, now).eligible, true);
assert.equal(evaluate(profile, { ...evidence, publicPosts: 0, activeDays: 0, publishedWorks: 1 }, null, now).eligible, true, "Published work is an alternative to feed activity.");
for (const change of [{ creatorAccessRevoked: true }, { isBanned: true }, { suspendedUntil: "2026-10-17T12:00:00Z" }, { bio: "short" }, { handle: "" }, { photoURL: "" }]) {
  assert.equal(evaluate({ ...profile, ...change }, evidence, null, now).eligible, false, JSON.stringify(change));
}
assert.equal(evaluate(profile, { ...evidence, emailVerified: false }, null, now).eligible, false);
assert.equal(evaluate(profile, { ...evidence, createdAt: "2026-10-15T12:00:00Z" }, null, now).eligible, false);
assert.equal(evaluate(profile, { ...evidence, createdAt: "invalid" }, null, now).eligible, false);
assert.equal(evaluate(profile, { ...evidence, activeDays: 1 }, null, now).eligible, false);
assert.equal(evaluate(profile, evidence, { status: "pending" }, now).eligible, false);
const rejected = { status: "rejected", reviewedAt: "2026-10-10T12:00:00Z" };
assert.equal(evaluate(profile, evidence, rejected, now).retryAt, "2026-10-17T12:00:00.000Z");
assert.equal(evaluate(profile, evidence, rejected, Date.parse("2026-10-17T12:00:00Z")).eligible, true);
const submission = { reason: "I publish original artwork and stories for the IleOtaku community.", category: "Artist", links: ["https://example.com/portfolio"] };
assert.equal(validate(submission).links.length, 1);
for (const change of [{ reason: "short" }, { reason: "x".repeat(1501) }, { category: "Admin" }, { links: [] }, { links: ["javascript:alert(1)"] }, { links: ["https://user:pass@example.com"] }]) assert.throws(() => validate({ ...submission, ...change }));

const { readerAccountPatch } = load("lib/creatorAccountPolicy.ts");
const creator = { isCreator: true, isVerified: true, verifiedType: "creator" };
assert.deepEqual(readerAccountPatch(creator, now), { isCreator: false, isPublisher: false, role: "reader", creatorAccessRevoked: true, isVerified: false, verified: false, verifiedType: null });
assert.equal(readerAccountPatch({ ...creator, isPlatinum: true }, now).isVerified, true, "Platinum entitlement survives a creator downgrade.");
assert.equal(readerAccountPatch({ ...creator, verificationExpiresAt: "2026-10-20T12:00:00Z" }, now).isVerified, true, "A paid white badge survives until its expiry.");
assert.equal(readerAccountPatch({ ...creator, verificationExpiresAt: "2026-10-15T12:00:00Z" }, now).isVerified, false);

const { shouldOfferTour } = load("lib/onboarding.ts");
assert.equal(shouldOfferTour(undefined, 0, now), false, "guests are never auto-interrupted");
assert.equal(shouldOfferTour(undefined, 1, now), false);
assert.equal(shouldOfferTour("2026-10-01T12:00:00Z", 0, now), true);
assert.equal(shouldOfferTour("2026-08-01T12:00:00Z", 0, now), false);
assert.equal(shouldOfferTour("invalid", 0, now), false);

const { splitClip, projectDuration, outputSize, validateProject, validateClipFile } = load("lib/clipStudio.ts");
const clip = { id: "a", duration: 10, start: 1, end: 9, speed: 2, volume: 1 };
assert.equal(projectDuration([clip]), 4);
const parts = splitClip(clip, 5, "b");
assert.equal(parts[0].end, parts[1].start);
assert.equal(projectDuration(parts), projectDuration([clip]), "Split must preserve duration.");
assert.throws(() => splitClip(clip, 1.1, "b"));
assert.deepEqual(outputSize("9:16", 1080), { width: 1080, height: 1920 });
assert.deepEqual(outputSize("16:9", 720), { width: 1280, height: 720 });
assert.deepEqual(outputSize("1:1", 720), { width: 720, height: 720 });
assert.doesNotThrow(() => validateProject([clip]));
for (const change of [{ start: -1 }, { end: 11 }, { speed: 0 }, { volume: 2 }, { duration: NaN }]) assert.throws(() => validateProject([{ ...clip, ...change }]));
assert.throws(() => validateProject([]));
assert.throws(() => validateProject(Array(9).fill(clip)));
assert.throws(() => validateProject([{ ...clip, duration: 200, start: 0, end: 200, speed: 1 }]));
assert.doesNotThrow(() => validateClipFile({ name: "capcut.mp4", type: "video/mp4", size: 1000 }));
assert.doesNotThrow(() => validateClipFile({ name: "alight.mov", type: "", size: 1000 }));
assert.throws(() => validateClipFile({ name: "composition.aep", type: "", size: 1000 }));
assert.throws(() => validateClipFile({ name: "video.mp4", type: "video/mp4", size: 101 * 1024 * 1024 }));
const { firstWebmClusterOffset } = load("lib/studioWebm.ts");
const ebml = [0x1a,0x45,0xdf,0xa3,0x80];
const segment = [0x18,0x53,0x80,0x67,0x01,255,255,255,255,255,255,255];
const infoWithDecoy = [0x15,0x49,0xa9,0x66,0x84,0x1f,0x43,0xb6,0x75];
const tracks = [0x16,0x54,0xae,0x6b,0x80];
const cluster = [0x1f,0x43,0xb6,0x75,255];
assert.equal(firstWebmClusterOffset(new Uint8Array([...ebml,...segment,...infoWithDecoy,...tracks,...cluster])),31,"Must parse element boundaries instead of matching a signature inside codec metadata.");
assert.throws(() => firstWebmClusterOffset(new Uint8Array(ebml)));
console.log("Creator downgrade, verification requirements/cooldowns, onboarding eligibility, clip timeline behavior, and WebM header boundaries passed.");

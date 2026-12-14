"use strict";
// Signed Cloudinary uploads (lib/server/uploadGrant.ts, app/api/cloudinary/sign): only signed-in
// users, only into folders they own, raw files only where the app uses them, images never SVG,
// and the browser never falls back to an unsigned preset.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const throwsStatus = (fn, status, msg) => assert.throws(fn, (e) => e.status === status, msg);

const fake = createFakeFirestore({
  "users/ada": { displayName: "Ada" },
  "users/bad": { displayName: "Banned", isBanned: true },
  "users/boss": { isAdmin: true, adminType: "super" },
  "publishedSeries/work1": { authorId: "ada" },
  "creatorWorks/draft1": { creatorId: "ada" },
  "publishedSeries/other": { authorId: "someone" },
  "conversations/c1": { participants: ["ada", "bo"] },
  "conversations/c2": { participants: ["bo", "cy"] },
});
const firebaseAdmin = {
  HttpError,
  adminDb: () => fake.db,
  async authenticate(request) {
    const uid = request.headers.get("x-test-uid");
    if (!uid) throw new HttpError(401, "Please sign in again.");
    return { uid, profile: fake.get(`users/${uid}`) ?? {} };
  },
  async handle(fn) {
    try { return await fn(); } catch (e) {
      if (e instanceof HttpError) return Response.json({ success: false, message: e.message }, { status: e.status });
      throw e;
    }
  },
};
const env = { NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "k123", CLOUDINARY_API_SECRET: "s3cret", NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET: "ileotaku_uploads" };
const mocks = {
  "server-only": {},
  "./firebaseAdmin": firebaseAdmin,
  "@/lib/server/firebaseAdmin": firebaseAdmin,
  "firebase-admin/firestore": {},
};
const globals = { process: { env }, Response, Request, URLSearchParams, Buffer };
const grant = loadTs("lib/server/uploadGrant.ts", { ...mocks, "./protectedVideo": loadTs("lib/server/protectedVideo.ts", mocks, globals) }, globals);

(async () => {
  // Folders: every one the app uses parses; anything else is refused.
  const ok = [
    ["avatars/ada", "image"], ["covers/ada", "image"], ["ads/ada", "image"], ["stickers/ada", "image"],
    ["feedComments/ada", "video"], ["group-photos/ada", "image"], ["wallpapers/ada", "image"],
    ["stories/ada", "image"], ["stories/ada", "video"], ["sounds/ada", "raw"], ["feed/images/ada", "image"],
    ["feed/videos/ada", "video"], ["feed/ada/covers", "image"], ["animations/ada/s1", "video"],
    ["animations/ada/s1/art", "image"], ["animations/ada/s1/subtitles", "raw"], ["chapters/work1/ch12", "image"],
    ["dms/c1", "raw"], ["dms/c1", "image"], ["dms/c1/voice", "video"], ["dms/c1/ada", "image"],
  ];
  for (const [folder, type] of ok) assert.equal(grant.parseFolder(folder, type).folder, folder, folder);
  for (const folder of ["", "secure-dms/c1", "avatars", "avatars/ada/../boss", "avatars/ada/x", "random/ada", "chapters/work1", "avatars/a b", "x".repeat(301)])
    throwsStatus(() => grant.parseFolder(folder, "image"), 400, `refuses ${JSON.stringify(folder.slice(0, 30))}`);
  throwsStatus(() => grant.parseFolder("avatars/ada", "raw"), 400, "no raw files as avatars");
  throwsStatus(() => grant.parseFolder("avatars/ada", "auto"), 400, "only image/video/raw");

  // Ownership.
  const can = (uid, folder, type = "image", admin = false) => grant.assertCanUploadTo(fake.db, uid, admin, grant.parseFolder(folder, type).scope);
  await can("ada", "avatars/ada");
  await assert.rejects(can("ada", "avatars/bo"), (e) => e.status === 403, "someone else's folder");
  await can("boss", "covers/ada", "image", true);
  await can("ada", "chapters/work1/ch6");
  await can("ada", "chapters/draft1/ch1");
  await assert.rejects(can("ada", "chapters/other/ch6"), (e) => e.status === 403, "someone else's series");
  await assert.rejects(can("ada", "chapters/missing/ch6"), (e) => e.status === 403, "a series that doesn't exist");
  await can("ada", "dms/c1", "raw");
  await assert.rejects(can("ada", "dms/c2/voice", "video"), (e) => e.status === 403, "a conversation you're not in");
  await can("ada", "dms/c1/ada", "image");
  await assert.rejects(can("ada", "dms/c2/ada", "image"), (e) => e.status === 403, "mobile DM folder, not a member");
  throwsStatus(() => grant.parseFolder("dms/c1/ada/x", "image"), 400, "no deeper DM folders");

  // Signature: Cloudinary's scheme over exactly the fields the browser sends.
  const g = grant.signUpload("avatars/ada", "image", { cloud: "demo", key: "k123", secret: "s3cret" }, "ileotaku_uploads", 1_700_000_000_000);
  const expected = createHash("sha1").update(`allowed_formats=${grant.IMAGE_FORMATS}&folder=avatars/ada&timestamp=1700000000&upload_preset=ileotaku_uploads` + "s3cret").digest("hex");
  assert.equal(g.signature, expected);
  assert.equal(g.timestamp, "1700000000");
  assert.equal(g.apiKey, "k123");
  assert.ok(!JSON.stringify(g).includes("s3cret"), "the secret never leaves the server");
  assert.ok(!grant.IMAGE_FORMATS.split(",").includes("svg"), "no SVG");
  const v = grant.signUpload("feed/videos/ada", "video", { cloud: "demo", key: "k", secret: "s" }, undefined, 1_700_000_000_000);
  assert.equal(v.allowedFormats, undefined);
  assert.equal(v.uploadPreset, undefined);
  assert.equal(v.signature, createHash("sha1").update("folder=feed/videos/ada&timestamp=1700000000s").digest("hex"));
  assert.equal(grant.signUpload("a/b", "video", { cloud: "d", key: "k", secret: "s" }, "bad preset!").uploadPreset, undefined, "odd preset names aren't signed");

  // The route.
  const antiCheat = { guardRate: async () => {} };
  const route = loadTs("app/api/cloudinary/sign/route.ts", { ...mocks, "@/lib/server/antiCheat": antiCheat, "@/lib/server/uploadGrant": grant }, globals);
  const post = (uid, body) => new Request("https://t.local/api/cloudinary/sign", { method: "POST", headers: { ...(uid ? { "x-test-uid": uid } : {}), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await route.POST(post(null, { folder: "avatars/ada", resourceType: "image" }))).status, 401, "signed out");
  assert.equal((await route.POST(post("bad", { folder: "avatars/bad", resourceType: "image" }))).status, 403, "banned");
  assert.equal((await route.POST(post("ada", { folder: "avatars/bo", resourceType: "image" }))).status, 403);
  assert.equal((await route.POST(post("ada", { folder: "../etc", resourceType: "image" }))).status, 400);
  const res = await route.POST(post("ada", { folder: "chapters/work1/ch7", resourceType: "image" }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.folder, "chapters/work1/ch7");
  assert.equal(body.uploadPreset, "ileotaku_uploads");
  assert.equal(res.headers.get("cache-control"), "private, no-store");

  // The browser always signs; no unsigned fallback is left behind.
  const client = fs.readFileSync("lib/cloudinary.ts", "utf8");
  assert.match(client, /\/api\/cloudinary\/sign/);
  assert.match(client, /form\.append\("signature", grant\.signature\)/);
  assert.doesNotMatch(client, /form\.append\("upload_preset", UPLOAD_PRESET/);
  // The only unsigned path is the not-configured (503) fallback, and it can't skip sign-in.
  assert.match(client, /response\.status === 503 && LEGACY_PRESET/);
  assert.equal((client.match(/unsigned: true/g) || []).length, 1);
  assert.ok(client.indexOf("if (!user) throw") < client.indexOf("response.status === 503"), "sign-in comes first");
  assert.equal((client.match(/api\.cloudinary\.com\/v1_1/g) || []).length, 1, "one upload path, the signed one");
  assert.match(fs.readFileSync("lib/antiCheat.ts", "utf8"), /upload: \[60, 60\]/);
  console.log("Signed upload grant tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });

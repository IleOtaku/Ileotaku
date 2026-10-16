"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { randomUUID } = require("node:crypto");

const records = new Map();
const authUsers = new Map();
let actorUid = "super";
const copy = value => structuredClone(value);
function snapshot(ref) { const value = records.get(ref.path); return { ref, id: ref.id, exists: !!value, data: () => copy(value) }; }
function doc(docPath) { return { path: docPath, id: docPath.split("/").at(-1), collection: name => collection(docPath + "/" + name), get: async () => snapshot(doc(docPath)) }; }
function collection(collectionPath, filters = []) {
  const query = {
    path: collectionPath, filters, doc: id => doc(collectionPath + "/" + (id ?? randomUUID())),
    where: (field, op, value) => collection(collectionPath, [...filters, { field, op, value }]),
    async get() {
      const docs = [...records.keys()].filter(key => key.startsWith(collectionPath + "/") && key.split("/").length === collectionPath.split("/").length + 1)
        .filter(key => filters.every(f => records.get(key)[f.field] === f.value)).map(key => snapshot(doc(key)));
      return { docs, empty: !docs.length, size: docs.length };
    },
  };
  return query;
}
let queue = Promise.resolve();
const db = {
  collection,
  runTransaction(work) {
    const execute = async () => {
      const writes = [];
      const tx = {
        async get(ref) { assert.equal(writes.length, 0, "All transaction reads must precede writes"); return ref.filters ? ref.get() : snapshot(ref); },
        update(ref, data) { writes.push({ kind: "update", ref, data }); },
        set(ref, data) { writes.push({ kind: "set", ref, data }); },
        create(ref, data) { writes.push({ kind: "create", ref, data }); },
      };
      const result = await work(tx);
      for (const w of writes) {
        if (w.kind === "create") assert.ok(!records.has(w.ref.path));
        if (w.kind === "update") assert.ok(records.has(w.ref.path));
      }
      for (const w of writes) records.set(w.ref.path, w.kind === "update" ? { ...records.get(w.ref.path), ...copy(w.data) } : copy(w.data));
      return result;
    };
    const pending = queue.then(execute); queue = pending.catch(() => {}); return pending;
  },
};
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const sdk = {
  adminDb: () => db, HttpError,
  async authenticate() {
    if (!records.has("users/" + actorUid)) throw new HttpError(401, "Sign in");
    const profile = copy(records.get("users/" + actorUid));
    return { uid: actorUid, profile, isSuperAdmin: profile.isAdmin && (!profile.adminType || profile.adminType === "super") };
  },
  async handle(work) { try { return await work(); } catch (error) { if (!(error instanceof HttpError)) throw error; return Response.json({ message: error.message }, { status: error.status }); } },
};
const cache = new Map();
function load(filename) {
  const full = path.resolve(filename);
  if (cache.has(full)) return cache.get(full);
  const module = { exports: {} }; cache.set(full, module.exports);
  const source = ts.transpileModule(fs.readFileSync(full, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = vm.createContext({ module, exports: module.exports, Response, URL, Date, console, process: { env: {} },
    require(name) {
      if (name.endsWith("firebaseAdmin")) return sdk;
      if (name.endsWith("syncVerificationSnapshots")) return { syncVerificationSnapshots: async () => true };
      if (name === "firebase-admin/auth") return { getAuth: () => ({ getUser: async uid => copy(authUsers.get(uid)) }) };
      if (name.startsWith("@/")) return load(name.slice(2) + ".ts");
      if (name.startsWith(".")) return load(path.resolve(path.dirname(full), name) + ".ts");
      throw new Error("Unexpected import: " + name);
    },
  });
  vm.runInContext(source, context, { filename });
  cache.set(full, module.exports); return module.exports;
}
const policy = load("lib/verificationRequirements.ts");
const editor = load("lib/videoEditor.ts");
const posters = load("lib/feedMedia.ts");
const onboarding = load("lib/onboarding.ts");
const account = load("app/api/admin/account-type/route.ts");
const activate = load("app/api/creator/account/route.ts");
const applications = load("app/api/verification/application/route.ts");
const moderation = load("app/api/admin/verification/route.ts");
const request = body => new Request("https://example.test/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const now = Date.now(), old = new Date(now - 14 * 86400000).toISOString();
const creator = { role: "creator", isCreator: true, isPublisher: false, displayName: "Test Creator", handle: "testcreator", photoURL: "https://example.test/photo.jpg", bio: "An original artist creating stories and motion for everyone.", coins: 83, isPlatinum: true, tier: "platinum", createdAt: old };
const evidence = { profile: creator, authCreatedAt: old, emailVerified: true, mediaPosts: 3, publishedWorks: 0, application: null };
const submission = { reason: "I create original illustrated stories and video edits. Here are samples of the work I own and publish for the community.", category: "Artist", links: ["https://example.test/portfolio"], originalWorkConfirmed: true };

(async () => {
  assert.equal(policy.evaluateVerificationRequirements(evidence, now).canApply, true);
  for (const changed of [
    { authCreatedAt: new Date(now - 86400000).toISOString() }, { emailVerified: false },
    { mediaPosts: 2 }, { profile: { ...creator, bio: "short" } }, { profile: { ...creator, creatorAccessRevoked: true } },
    { profile: { ...creator, isBanned: true } }, { profile: { ...creator, suspendedUntil: new Date(now + 86400000).toISOString() } },
    { application: { status: "pending" } }, { application: { status: "rejected", reviewedAt: new Date(now - 86400000).toISOString() } },
  ]) assert.equal(policy.evaluateVerificationRequirements({ ...evidence, ...changed }, now).canApply, false);
  assert.equal(policy.evaluateVerificationRequirements({ ...evidence, mediaPosts: 0, publishedWorks: 1 }, now).canApply, true);
  assert.equal(policy.evaluateVerificationRequirements({ ...evidence, application: { status: "rejected", reviewedAt: new Date(now - 7 * 86400000).toISOString() } }, now).canApply, true);
  for (const body of [null, { ...submission, reason: "short" }, { ...submission, links: ["javascript:alert(1)"] }, { ...submission, links: [] }, { ...submission, originalWorkConfirmed: false }]) assert.throws(() => policy.parseVerificationSubmission(body));

  records.set("users/super", { isAdmin: true, adminType: "super" });
  records.set("users/sub", { isAdmin: true, adminType: "sub" });
  records.set("users/creator", { ...creator, isVerified: true, verifiedType: "creator", verificationExpiresAt: null });
  authUsers.set("creator", { metadata: { creationTime: old }, emailVerified: true });
  records.set("verificationApplications/creator", { uid: "creator", status: "approved", reviewedAt: old });
  for (let i = 0; i < 3; i++) records.set("creatorFeed/p" + i, { uid: "creator", videoUrl: "https://example.test/video.mp4", isDraft: false });
  actorUid = "sub";
  assert.equal((await account.POST(request({ targetUid: "creator", accountType: "reader", reason: "Repeated infringement reports" }))).status, 403);
  actorUid = "super";
  assert.equal((await account.POST(request({ targetUid: "creator", accountType: "reader", reason: "Repeated infringement reports" }))).status, 200);
  let current = records.get("users/creator");
  assert.equal(current.isCreator, false); assert.equal(current.role, "reader"); assert.equal(current.creatorAccessRevoked, true); assert.equal(current.isVerified, false);
  assert.equal(current.coins, 83); assert.equal(current.isPlatinum, true); assert.equal(current.tier, "platinum");
  assert.ok([...records.keys()].some(key => key.startsWith("accountTypeAudit/")));
  const notification = [...records.entries()].find(([key]) => key.startsWith("users/creator/notifications/"))[1];
  assert.equal(notification.isRead, false); assert.equal(notification.actionURL, "/contact");
  actorUid = "creator";
  assert.equal((await activate.POST(request({}))).status, 403);
  assert.equal((await applications.POST(request(submission))).status, 409);
  actorUid = "sub";
  assert.equal((await account.POST(request({ targetUid: "creator", accountType: "creator" }))).status, 403);
  actorUid = "super";
  assert.equal((await account.POST(request({ targetUid: "super", accountType: "reader", reason: "This should be protected" }))).status, 403);
  assert.equal((await account.POST(request({ targetUid: "creator", accountType: "creator" }))).status, 200);
  records.delete("verificationApplications/creator");
  actorUid = "creator";
  const attempts = await Promise.all([applications.POST(request(submission)), applications.POST(request(submission))]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  const app = records.get("verificationApplications/creator");
  assert.equal(app.status, "pending"); assert.equal(app.uid, "creator"); assert.equal(app.eligibilitySnapshot.mediaPosts, 3); assert.equal(app.originalWorkConfirmed, true);
  actorUid = "super";
  assert.equal((await moderation.POST(request({ targetUid: "creator", action: "approve", verifiedType: "creator" }))).status, 200);
  assert.equal(records.get("users/creator").verifiedType, "creator"); assert.equal(records.get("users/creator").verificationExpiresAt, null);
  assert.equal((await moderation.POST(request({ targetUid: "creator", action: "approve", verifiedType: "creator" }))).status, 409);
  await account.POST(request({ targetUid: "creator", accountType: "reader", reason: "Access removed after review" }));
  assert.equal((await moderation.POST(request({ targetUid: "creator", action: "grant", verifiedType: "creator" }))).status, 409);
  // Downgrading a white-verified reader's creator account preserves their paid white entitlement.
  records.set("users/white", { ...creator, isVerified: true, verifiedType: null, verificationExpiresAt: "2099-01-01T00:00:00Z" });
  assert.equal((await account.POST(request({ targetUid: "white", accountType: "reader", reason: "Creator access no longer needed" }))).status, 200);
  assert.equal(records.get("users/white").isVerified, true); assert.equal(records.get("users/white").verificationExpiresAt, "2099-01-01T00:00:00Z");

  assert.equal(posters.getPostVideoPoster({ videoUrl: "https://res.cloudinary.com/demo/video/upload/v1/clip.mp4", videoCoverUrl: "https://example.test/chosen.jpg" }), "https://example.test/chosen.jpg");
  assert.notEqual(posters.getPostVideoPoster({ videoUrl: "https://res.cloudinary.com/demo/video/upload/v1/clip.mp4", videoPosterUrl: "https://example.test/old-broken.jpg" }), "https://example.test/old-broken.jpg");
  assert.equal(posters.getPostVideoPoster({ videoUrl: "https://example.test/clip.mp4", videoPosterUrl: "https://example.test/fallback.jpg" }), "https://example.test/fallback.jpg");

  assert.equal(onboarding.isRecentSignup(new Date(now - 30 * 86400000).toISOString(), now), true);
  assert.equal(onboarding.isRecentSignup(new Date(now - 31 * 86400000).toISOString(), now), false);
  assert.equal(onboarding.isRecentSignup("invalid", now), false);
  assert.notEqual(onboarding.onboardingStorageKey("a"), onboarding.onboardingStorageKey("b"));
  assert.notEqual(onboarding.onboardingStorageKey(), onboarding.onboardingStorageKey("a"));
  const clip = { id: "first", duration: 10, width: 1920, height: 1080, start: 0, end: 10, speed: 1, muted: false };
  const project = { clips: [clip], aspect: "original", fit: "contain", look: "none", text: "", textPosition: "bottom", volume: 1, coverClipId: "first", coverTime: 0 };
  assert.equal(editor.needsVideoRender(project), false);
  assert.equal(editor.projectDuration({ clips: [{ ...clip, start: 2, end: 8, speed: 2 }, { ...clip, start: 1, end: 5, speed: 0.5 }] }), 11);
  for (const clips of [[], [{ ...clip, start: 9, end: 8 }], [{ ...clip, end: Infinity }], [{ ...clip, speed: 0 }], [{ ...clip, duration: 200, end: 200 }]]) assert.throws(() => editor.validateClipProject({ ...project, clips }));
  assert.equal(editor.needsVideoRender({ ...project, text: "Original title" }), true);
  const size = editor.editorDimensions({ ...project, aspect: "9:16" });
  assert.equal(size.width % 2, 0); assert.equal(size.height % 2, 0); assert.ok(size.width <= 1080 && size.height <= 1920);
  assert.deepEqual(Array.from(editor.moveEditorClip([clip, { ...clip, id: "second" }], 0, 1), c => c.id), ["second", "first"]);
  console.log("Creator account transactions, authority, permanent/paid badges, verification evidence/cooldown/concurrency, onboarding windows and clip timeline policy passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });

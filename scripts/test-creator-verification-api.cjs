"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const ts = require("typescript");
function load(path, mocks = {}) {
  const mod = new Module(path, module); mod.filename = path; mod.paths = module.paths;
  mod.require = name => Object.hasOwn(mocks, name) ? mocks[name] : require(name);
  mod._compile(ts.transpileModule(fs.readFileSync(path, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, path);
  return mod.exports;
}
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
let caller, evidence, badgeSyncs = 0, sequence = 0;
const documents = new Map();
const ref = path => ({ path, id: path.split("/").at(-1),
  collection: name => collection(`${path}/${name}`),
  get: async () => snapshot(path),
  update: async patch => { documents.set(path, { ...documents.get(path), ...patch }); },
});
const collection = path => ({ doc: id => ref(`${path}/${id ?? `auto-${++sequence}`}`) });
const snapshot = path => ({ exists: documents.has(path), data: () => documents.get(path) });
const db = { collection, runTransaction: async fn => {
  const writes = [];
  const result = await fn({ get: async r => snapshot(r.path), update: (r, patch) => writes.push(() => documents.set(r.path, { ...documents.get(r.path), ...patch })), set: (r, value) => writes.push(() => documents.set(r.path, value)) });
  writes.forEach(write => write()); return result;
} };
const helpers = {
  HttpError, adminDb: () => db,
  authenticate: async (request, role) => {
    if (!request.headers.get("authorization")) throw new HttpError(401, "Sign in");
    if (role === "super" && !caller.isSuperAdmin) throw new HttpError(403, "Super admin required");
    return caller;
  },
  handle: async fn => { try { return await fn(); } catch (error) { if (!(error instanceof HttpError)) throw error; return Response.json({ message: error.message }, { status: error.status }); } },
};
const mocks = {
  "@/lib/server/firebaseAdmin": helpers,
  "@/lib/server/verificationEvidence": { getVerificationEvidence: async () => evidence },
  "@/lib/verificationPolicy": load("lib/verificationPolicy.ts"),
  "@/lib/creatorAccountPolicy": load("lib/creatorAccountPolicy.ts"),
  "@/lib/server/verificationSnapshots": { syncVerificationSnapshots: async () => { badgeSyncs++; } },
};
const phonePushes = [];
mocks["@/lib/server/noticePush"] = load("lib/server/noticePush.ts", {
  "@/lib/notificationPreferences": load("lib/notificationPreferences.ts"),
  "./firebaseAdmin": helpers,
  "./nativePush": { sendNativePush: async input => { phonePushes.push(input); return Response.json({ success: true }); } },
});
const application = load("app/api/verification/application/route.ts", mocks);
const review = load("app/api/verification/review/route.ts", mocks);
const account = load("app/api/admin/creator-account/route.ts", mocks);
const request = (body, signedIn = true) => new Request("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json", ...(signedIn ? { Authorization: "Bearer test-token" } : {}) }, body: JSON.stringify(body) });
const creator = { isCreator: true, displayName: "Artist", handle: "artist", photoURL: "https://example.com/a.png", bio: "Original artwork and stories from my own studio.", isVerified: false };
const input = { reason: "I create original artwork and stories for the IleOtaku community.", category: "Artist", links: ["https://example.com/art"] };

(async () => {
  documents.set("users/artist", { ...creator });
  evidence = { createdAt: "2020-01-01", emailVerified: true, publicPosts: 3, activeDays: 2, publishedWorks: 0 };
  caller = { uid: "artist", profile: creator, isSuperAdmin: false };
  assert.equal((await application.POST(request(input, false))).status, 401);
  assert.equal((await application.POST(request({ ...input, uid: "victim", isPlatinum: true, isVerified: true }))).status, 200);
  assert.equal(documents.get("verificationApplications/artist").status, "pending");
  assert.equal(documents.has("verificationApplications/victim"), false, "Caller identity cannot be forged in the request body.");
  assert.equal((await application.POST(request(input))).status, 403, "A second pending application must be rejected.");
  caller = { uid: "sub", profile: { isAdmin: true, adminType: "sub" }, isSuperAdmin: false };
  assert.equal((await account.POST(request({ targetUid: "artist", action: "revert", reason: "Account review completed" }))).status, 403);
  assert.equal(documents.get("users/artist").isCreator, true);
  caller = { uid: "super", profile: { isAdmin: true, adminType: "super" }, isSuperAdmin: true };
  assert.equal((await account.POST(request({ targetUid: "artist", action: "revert", reason: "Account review completed" }))).status, 200);
  assert.equal(documents.get("users/artist").role, "reader");
  assert.equal(documents.get("users/artist").creatorAccessRevoked, true);
  assert.equal(documents.get("creatorAccess/artist").revoked, true);
  assert.equal(documents.get("verificationApplications/artist").status, "rejected");
  assert.equal((await review.POST(request({ targetUid: "artist", action: "approve", verifiedType: "creator" }))).status, 409, "A stale admin tab cannot approve an application invalidated by demotion.");
  const notice = [...documents].find(([path]) => path.startsWith("users/artist/notifications/"))[1];
  assert.equal(notice.isRead, false); assert.equal(notice.actionURL, "/creator");
  const noticeId = [...documents.keys()].find(path => path.startsWith("users/artist/notifications/")).split("/").at(-1);
  assert.ok(phonePushes.some(p => p.targetUid === "artist" && p.dispatchId === "notif:artist:" + noticeId && p.url === "/creator"), "The demotion notice reaches the creator's phone, once, after the transaction commits.");
  assert.equal([...documents.keys()].filter(path => path.startsWith("creatorAccountAudit/")).length, 1);
  assert.equal(badgeSyncs, 1);
  assert.equal((await account.POST(request({ targetUid: "artist", action: "restore", reason: "Review complete, access restored" }))).status, 200);
  assert.equal(documents.get("users/artist").isCreator, true);
  assert.equal(documents.get("creatorAccess/artist").revoked, false);
  assert.equal(documents.get("users/artist").isVerified, false, "Restoration cannot silently grant verification.");
  documents.set("users/protected", { isCreator: true, isAdmin: true });
  assert.equal((await account.POST(request({ targetUid: "protected", action: "revert", reason: "Account review completed" }))).status, 403);
  assert.equal((await account.POST(request({ targetUid: "artist", action: "revert", reason: "short" }))).status, 400);
  documents.delete("verificationApplications/artist");
  caller = { uid: "artist", profile: creator, isSuperAdmin: false };
  evidence = { ...evidence, createdAt: new Date().toISOString() };
  assert.equal((await application.POST(request({ ...input, createdAt: "2000-01-01" }))).status, 403, "Profile/body age cannot bypass trusted Auth account age.");
  evidence = { ...evidence, createdAt: "2020-01-01" };
  await application.POST(request(input));
  caller = { uid: "moderator", profile: { isAdmin: true }, isSuperAdmin: true };
  assert.equal((await review.POST(request({ targetUid: "artist", action: "approve", verifiedType: "publisher" }))).status, 409, "Creator cannot be approved as a publisher without publisher status.");
  assert.equal((await review.POST(request({ targetUid: "artist", action: "approve", verifiedType: "creator" }))).status, 200);
  assert.equal(documents.get("users/artist").verifiedType, "creator");
  assert.equal(documents.get("verificationApplications/artist").status, "approved");
  assert.equal((await review.POST(request({ targetUid: "artist", action: "reject", reason: "Duplicate review" }))).status, 409);
  console.log("Authenticated creator downgrade/restore, atomic review transitions, forged identity/age, and stale approval regression tests passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });

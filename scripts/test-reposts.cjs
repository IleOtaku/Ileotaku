"use strict";
/** Reposts: one per person, never your own post, count kept in step, author notified once. */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fake = createFakeFirestore({
  "users/fan": { displayName: "Fan", handle: "fan" },
  "users/author": { displayName: "Author" },
  "users/banned": { displayName: "Suspended", suspendedUntil: "2999-01-01T00:00:00Z" },
  "creatorFeed/p1": { uid: "author", createdAt: "2026-11-30T00:00:00Z", likes: [] },
  "creatorFeed/draft": { uid: "author", isDraft: true, likes: [] },
});
const firebaseAdmin = {
  HttpError,
  adminDb: () => fake.db,
  async authenticate(req) { const uid = req.headers.get("authorization")?.replace("Bearer ", ""); if (!uid) throw new HttpError(401, "Sign in"); return { uid, profile: fake.get(`users/${uid}`) ?? {} }; },
  async handle(fn) { try { return await fn(); } catch (e) { if (e instanceof HttpError) return Response.json({ success: false, message: e.message }, { status: e.status }); throw e; } },
};
const route = loadTs("app/api/feed/repost/route.ts", {
  "firebase-admin/firestore": { FieldValue },
  "@/lib/server/firebaseAdmin": firebaseAdmin,
  "next/server": { NextResponse: { json: (b, i) => Response.json(b, i) } },
}, { Response, Request, process: { env: {} } });
const post = (uid, body) => route.POST(new Request("https://x.test/api", { method: "POST", headers: { "Content-Type": "application/json", ...(uid ? { Authorization: `Bearer ${uid}` } : {}) }, body: JSON.stringify(body) }));
const notes = () => fake.paths("users/author/notifications/").length;

(async () => {
  assert.equal((await post("fan", { postId: "p1", repost: true })).status, 200);
  assert.equal(fake.get("creatorFeed/p1").repostCount, 1);
  assert.equal(fake.get("creatorFeed/p1/reposts/fan").displayName, "Fan");
  assert.equal(fake.get("users/fan/reposts/p1").postUid, "author", "listed on the reposter's profile");
  assert.equal(notes(), 1, "the author hears about it");

  assert.equal((await (await post("fan", { postId: "p1", repost: true })).json()).changed, false, "reposting twice counts once");
  assert.equal(fake.get("creatorFeed/p1").repostCount, 1);
  assert.equal(notes(), 1, "and notifies once");

  assert.equal((await post("fan", { postId: "p1", repost: false })).status, 200);
  assert.equal(fake.get("creatorFeed/p1").repostCount, 0);
  assert.equal(fake.get("users/fan/reposts/p1"), undefined);
  assert.equal((await (await post("fan", { postId: "p1", repost: false })).json()).changed, false, "undoing twice never goes below zero");
  assert.equal(fake.get("creatorFeed/p1").repostCount, 0);

  assert.equal((await post("author", { postId: "p1", repost: true })).status, 400, "no reposting your own post");
  assert.equal((await post("fan", { postId: "draft", repost: true })).status, 404, "drafts can't be reposted");
  assert.equal((await post("fan", { postId: "missing", repost: true })).status, 404);
  assert.equal((await post("banned", { postId: "p1", repost: true })).status, 403, "suspended accounts can't repost");
  assert.equal((await post(null, { postId: "p1", repost: true })).status, 401);
  assert.equal((await post("fan", { postId: "p1", repost: "yes" })).status, 400);

  // Reposts count towards ranking like other strong signals, capped at one per viewer.
  const R = loadTs("lib/server/feedRanker.ts", {}, {});
  const base = { id: "x", uid: "a", createdAt: "2026-11-30T00:00:00Z", likes: [], viewCount: 20 };
  assert.ok(R.engagementRate({ ...base, repostCount: 5 }) > R.engagementRate(base));
  assert.equal(R.engagementRate({ ...base, repostCount: 20 }), R.engagementRate({ ...base, repostCount: 1e9 }), "capped at the audience");
  console.log("Reposts: once per person, not your own or a draft, suspended accounts refused, count and profile list in step, author notified once, ranked as a capped signal.");
})().catch((e) => { console.error(e); process.exitCode = 1; });

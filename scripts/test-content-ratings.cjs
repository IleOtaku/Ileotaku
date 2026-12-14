#!/usr/bin/env node
"use strict";
/**
 * Content ratings (lib/contentRatings.ts) against the real modules: who may see what, the For You
 * filter, report holds, the moderation queue and every moderator decision, and the animation
 * playback gate.
 */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
const NOW = Date.parse("2026-12-14T12:00:00Z");
const ADULT = { ageConfirmedAt: "2026-01-01T00:00:00Z", adultFrom: "2000-01-01T00:00:00.000Z" };
const TEEN = { ageConfirmedAt: "2026-01-01T00:00:00Z", adultFrom: "2030-06-01T00:00:00.000Z" };
const VERIFIED = { ...ADULT, adultVerifiedAt: "2026-02-01T00:00:00Z", showExplicit: true };
const VERIFIED_OFF = { ...ADULT, adultVerifiedAt: "2026-02-01T00:00:00Z", showExplicit: false };

const r = loadTs("lib/contentRatings.ts");

(async () => {
  /* ------------------------------------------------------------ levels */
  assert.equal(r.viewerMaturity(null, NOW), "general", "signed out sees general only");
  assert.equal(r.viewerMaturity({}, NOW), "general", "no date of birth yet");
  assert.equal(r.viewerMaturity(TEEN, NOW), "general", "under 18");
  assert.equal(r.viewerMaturity(ADULT, NOW), "mature", "18+ by date of birth");
  assert.equal(r.viewerMaturity(VERIFIED_OFF, NOW), "mature", "ID-checked but explicit switched off");
  assert.equal(r.viewerMaturity(VERIFIED, NOW), "explicit");
  assert.equal(r.asMaturity("spicy"), "general");
  assert.equal(r.authorMayRate("explicit", ADULT), false, "explicit needs an ID check");
  assert.equal(r.authorMayRate("explicit", VERIFIED_OFF), true);
  assert.equal(r.authorMayRate("mature", TEEN), true, "anyone may rate more cautiously");

  /* -------------------------------------------------------- visibility */
  const general = { uid: "a" };
  const mature = { uid: "a", maturity: "mature", maturityReview: "pending" };
  const explicitPending = { uid: "a", maturity: "explicit", maturityReview: "pending" };
  const explicitOk = { uid: "a", maturity: "explicit", maturityReview: "approved" };
  const removed = { uid: "a", moderationRemovedAt: "2026-12-14" };
  const vis = (post, uid, profile) => r.postVisibility(post, { uid, profile }, NOW);
  assert.equal(vis(general, null, null), "visible");
  assert.equal(vis(mature, null, null), "sign_in");
  assert.equal(vis(mature, "t", TEEN), "too_young");
  assert.equal(vis(mature, "b", ADULT), "visible", "mature shows while queued");
  assert.equal(vis(explicitOk, "b", ADULT), "verify");
  assert.equal(vis(explicitOk, "v", VERIFIED), "visible");
  assert.equal(vis(explicitPending, "v", VERIFIED), "pending", "explicit waits for a moderator");
  assert.equal(vis(explicitPending, "a", {}), "visible", "the author sees their own post");
  assert.equal(vis(removed, "a", {}), "removed", "removed even for the author");
  assert.equal(vis(removed, "x", { isAdmin: true }), "visible", "admins see everything");
  same(
    r.visibleToViewer([general, mature, explicitPending, explicitOk, removed], "explicit", "z"),
    [general, mature, explicitOk],
  );
  same(r.visibleToViewer([general, mature, explicitOk], "general"), [general]);

  /* -------------------------------------------------------- animations */
  assert.equal(r.animationMaturity({ contentRating: "all" }), "general");
  assert.equal(r.animationMaturity({ contentRating: "13+" }), "general");
  assert.equal(r.animationMaturity({ contentRating: "16+" }), "mature");
  assert.equal(r.animationMaturity({ contentRating: "18+" }), "mature");
  assert.equal(r.animationMaturity({ contentRating: "all", maturity: "explicit" }), "explicit", "new field wins");
  assert.equal(r.seriesMaturity({ ageRating: "R" }), "explicit");
  assert.equal(r.seriesMaturity({ ageRating: "PG-13" }), "general");

  /* --------------------------------------------------- For You filter */
  const ranker = loadTs("lib/server/feedRanker.ts", { "@/lib/boostConfig": { BOOST_TIERS: { 1: { multiplier: 1 }, 2: { multiplier: 1 }, 3: { multiplier: 1 } } } });
  const post = (id, extra = {}) => ({
    id, uid: "author-" + id, content: "", likes: [], commentCount: 0, viewCount: 10, uniqueViewers: 10, watchTime: 0,
    createdAt: new Date(NOW - 3600_000).toISOString(), mediaType: "video", videoUrl: "https://x/v.mp4", forYouEligible: true,
    isDraft: false, boostLevel: 0, ...extra,
  });
  const pool = [post("g"), post("m", { maturity: "mature", maturityReview: "pending" }),
    post("e", { maturity: "explicit", maturityReview: "approved" }), post("ep", { maturity: "explicit", maturityReview: "pending" }),
    post("rm", { moderationRemovedAt: "x" }), post("held")];
  const viewer = (maturity, extra = {}) => ({ uid: "v", following: new Set(), followedTags: new Set(), interestTags: {}, interestCreators: {},
    seen: new Set(), hiddenPosts: new Set(), hiddenCreators: new Set(), maturity, heldPosts: new Set(["held"]), ...extra });
  const ids = (v) => ranker.scorePosts(pool, v, NOW).map((s) => s.post.id).sort();
  same(ids(viewer("general")), ["g"], "signed out / teens: general only, held post out");
  same(ids(viewer("mature")), ["g", "m"]);
  same(ids(viewer("explicit")), ["e", "g", "m"], "explicit only once approved; removed never");
  same(ids(viewer(undefined)), ["g"], "no level given means general");

  /* ------------------------------------------------------ report holds */
  const poolMod = loadTs("lib/server/feedPool.ts", { "@/lib/aiShorts": { isAiShort: () => true } });
  const rep = (targetId, reporterId, reason = "inappropriate", extra = {}) => ({ targetType: "post", targetId, reporterId, reason, status: "pending", ...extra });
  const held = poolMod.heldFromReports([
    rep("p1", "a"), rep("p1", "b", "wrong_rating"), rep("p1", "c", "underage"),
    rep("p2", "a"), rep("p2", "a"), rep("p2", "a"), // one person, three times
    rep("p3", "a", "spam"), rep("p3", "b", "spam"), rep("p3", "c", "spam"), // not about the content
    rep("p4", "a"), rep("p4", "b"), rep("p4", "c", "inappropriate", { status: "resolved" }),
  ]);
  same([...held], ["p1"], "three different people, content reasons, still open");

  /* ------------------------------------------------- moderation queue */
  const fake = createFakeFirestore({
    "users/creator": { displayName: "Creator" },
    "users/mod": { displayName: "Mod", isAdmin: true, adminType: "sub" },
    "creatorFeed/rated": { uid: "creator", displayName: "Creator", content: "spooky", mediaType: "image", attachments: ["https://res.cloudinary.com/x/a.jpg"], maturity: "mature", maturityReview: "pending", createdAt: "2026-12-14T10:00:00Z", forYouEligible: true },
    "creatorFeed/explicit": { uid: "creator", displayName: "Creator", content: "", mediaType: "video", videoUrl: "https://res.cloudinary.com/x/video/upload/v1/e.mp4", maturity: "explicit", maturityReview: "pending", createdAt: "2026-12-14T09:00:00Z", forYouEligible: true },
    "creatorFeed/reported": { uid: "creator", displayName: "Creator", content: "gore", mediaType: "none", createdAt: "2026-12-13T09:00:00Z", forYouEligible: true },
    "creatorFeed/plain": { uid: "creator", displayName: "Creator", content: "hi", createdAt: "2026-12-13T09:00:00Z" },
    "reports/r1": rep("reported", "u1", "wrong_rating", { createdAt: "2026-12-14T08:00:00Z", details: "blood everywhere" }),
    "reports/r2": rep("reported", "u2", "inappropriate", { createdAt: "2026-12-14T08:10:00Z" }),
    "reports/r3": rep("reported", "u3", "underage", { createdAt: "2026-12-14T08:20:00Z" }),
    "reports/r4": rep("plain", "u1", "spam", { createdAt: "2026-12-14T08:30:00Z" }),
    "reports/r5": rep("gone", "u1", "inappropriate", { createdAt: "2026-12-14T08:40:00Z" }),
    "reports/other": { targetType: "comment", targetId: "c1", reporterId: "u1", reason: "spam", status: "pending" },
  });
  const firebaseAdmin = { HttpError, adminDb: () => fake.db };
  const mod = loadTs("lib/server/contentModeration.ts", {
    "firebase-admin/firestore": { FieldValue },
    "@/lib/server/firebaseAdmin": firebaseAdmin,
  });
  const q = await mod.loadQueue(fake.db);
  same(q.items.map((i) => i.postId), ["reported", "explicit", "plain", "gone", "rated"], "held first, then explicit, then most reported, then oldest");
  same(q.counts, { needsRating: 2, reported: 3, held: 1 });
  const reported = q.items[0];
  assert.equal(reported.held, true);
  assert.equal(reported.reports.reporters, 3);
  same(reported.reports.details, ["blood everywhere"]);
  assert.equal(q.items.find((i) => i.postId === "gone").post, null, "deleted post still listed so its reports can be closed");

  const admin = { uid: "mod", name: "Mod" };
  const doc = (p) => fake.get(p);
  const notes = () => fake.paths("users/creator/notifications/");

  await assert.rejects(mod.moderatePost(fake.db, admin, { postId: "rated", action: "rerate" }), /rating/);
  await assert.rejects(mod.moderatePost(fake.db, admin, { postId: "rated", action: "remove", note: "" }), /why/);
  await assert.rejects(mod.moderatePost(fake.db, admin, { postId: "../x", action: "approve" }), /post/);
  await assert.rejects(mod.moderatePost(fake.db, admin, { postId: "rated", action: "nuke" }), /Unknown/);

  // Approve: the creator's rating stands.
  await mod.moderatePost(fake.db, admin, { postId: "explicit", action: "approve" });
  assert.equal(doc("creatorFeed/explicit").maturityReview, "approved");
  assert.equal(doc("creatorFeed/explicit").maturity, "explicit");
  assert.equal(notes().length, 0, "no notice when nothing changed");

  // Re-rate: locked, reports actioned, creator told.
  await mod.moderatePost(fake.db, admin, { postId: "reported", action: "rerate", maturity: "mature", note: "graphic injury" });
  const rr = doc("creatorFeed/reported");
  assert.equal(rr.maturity, "mature");
  assert.equal(rr.maturityReview, "approved");
  assert.ok(rr.maturityLockedAt, "a moderator's rating is locked");
  for (const id of ["r1", "r2", "r3"]) assert.equal(doc("reports/" + id).status, "actioned", id);
  assert.equal(notes().length, 1);
  assert.match(fake.get(notes()[0]).body, /Mature 18\+: graphic injury/);

  // Dismiss: reports closed, post untouched.
  await mod.moderatePost(fake.db, admin, { postId: "plain", action: "dismiss" });
  assert.equal(doc("reports/r4").status, "resolved");
  assert.equal(doc("creatorFeed/plain").maturity, undefined);

  // Remove then restore.
  await mod.moderatePost(fake.db, admin, { postId: "rated", action: "remove", note: "Shows real violence" });
  const removedPost = doc("creatorFeed/rated");
  assert.ok(removedPost.moderationRemovedAt);
  assert.equal(removedPost.forYouEligible, false);
  assert.equal(notes().length, 2);
  await assert.rejects(mod.moderatePost(fake.db, admin, { postId: "rated", action: "remove", note: "again" }), /already/);
  await mod.moderatePost(fake.db, admin, { postId: "rated", action: "restore" });
  const restored = doc("creatorFeed/rated");
  assert.equal(restored.moderationRemovedAt, undefined);
  assert.equal(restored.forYouEligible, true, "For You eligibility comes back as it was");
  assert.equal(restored.forYouEligibleBeforeRemoval, undefined);

  // A deleted post: only its reports are closed.
  await assert.rejects(mod.moderatePost(fake.db, admin, { postId: "gone", action: "approve" }), /no longer exists/);
  await mod.moderatePost(fake.db, admin, { postId: "gone", action: "dismiss" });
  assert.equal(doc("reports/r5").status, "resolved");
  assert.equal(doc("reports/other").status, "pending", "other kinds of reports are left alone");

  const restoredQueue = await mod.loadQueue(fake.db);
  same(restoredQueue.items.map((i) => i.postId), ["rated"], "a restored post still needs its rating confirmed");
  await mod.moderatePost(fake.db, admin, { postId: "rated", action: "approve" });
  const audit = fake.paths("moderationAudit/");
  assert.equal(audit.length, 7, "every decision is logged");
  const after = await mod.loadQueue(fake.db);
  same(after.items.map((i) => i.postId), [], "queue is empty once everything is decided");

  /* ---------------------------------------------- animation playback gate */
  const animFake = createFakeFirestore({
    "users/teen": TEEN,
    "users/adult": ADULT,
    "users/verified": VERIFIED,
    "users/author": {},
    "animationSeries/m": { status: "approved", authorId: "author", maturity: "mature", source: "creator" },
    "animationSeries/m/episodes/e1": { status: "approved", episodeNumber: 1, videoUrl: "https://res.cloudinary.com/x/video/upload/v1/a.mp4", publicId: "animations/author/m/a" },
    "animationSeries/x": { status: "approved", authorId: "author", maturity: "explicit", source: "creator" },
    "animationSeries/x/episodes/e1": { status: "approved", episodeNumber: 1, videoUrl: "https://res.cloudinary.com/x/video/upload/v1/b.mp4", publicId: "animations/author/x/b" },
    "animationSeries/g": { status: "approved", authorId: "author", contentRating: "13+", source: "creator" },
    "animationSeries/g/episodes/e1": { status: "approved", episodeNumber: 1, videoUrl: "https://res.cloudinary.com/x/video/upload/v1/c.mp4", publicId: "animations/author/g/c" },
  });
  const authenticate = async (request) => {
    const uid = (request.headers.get("authorization") || "").replace("Bearer ", "");
    if (!uid) throw new HttpError(401, "Please sign in again.");
    return { uid, profile: animFake.get("users/" + uid) || {} };
  };
  const handle = async (fn) => {
    try { return await fn(); } catch (e) { return Response.json({ message: e.message }, { status: e.status || 500 }); }
  };
  const animAdmin = { HttpError, adminDb: () => animFake.db, authenticate, handle };
  const routeMocks = { "@/lib/server/firebaseAdmin": animAdmin, "./firebaseAdmin": animAdmin, "server-only": {}, "firebase-admin/firestore": { FieldValue } };
  const episodes = loadTs("app/api/animation/episodes/route.ts", routeMocks, { Response, fetch: async () => { throw new Error("no network"); } });
  const list = loadTs("app/api/animation/route.ts", routeMocks, { Response });
  const get = (series, who) => episodes.GET(new Request(`https://t.local/api/animation/episodes?seriesId=${series}`, { headers: who ? { authorization: "Bearer " + who } : {} }));
  assert.equal((await get("g")).status, 200, "general plays signed out");
  assert.equal((await get("m")).status, 401, "mature needs sign-in");
  assert.equal((await get("m", "teen")).status, 403, "and an adult");
  assert.equal((await get("m", "adult")).status, 200);
  assert.equal((await get("x", "adult")).status, 403, "explicit needs an ID check");
  assert.equal((await get("x", "verified")).status, 200);
  assert.equal((await get("x", "author")).status, 200, "the creator can always watch their own");
  const catalog = async (who) => (await (await list.GET(new Request("https://t.local/api/animation", { headers: who ? { authorization: "Bearer " + who } : {} }))).json()).series.map((s) => s.id).sort();
  same(await catalog(), ["g", "m"], "public catalog never lists explicit");
  same(await catalog("verified"), ["g", "m", "x"]);
  const detail = await list.GET(new Request("https://t.local/api/animation?id=x"));
  assert.equal(detail.status, 403);

  // Creators can't lower a live series' rating; an admin can, and it locks.
  const patch = (who, body) => list.PATCH(new Request("https://t.local/api/animation", { method: "PATCH", headers: { authorization: "Bearer " + who }, body: JSON.stringify(body) }));
  assert.equal((await patch("author", { id: "m", maturity: "general" })).status, 403);
  assert.equal((await patch("author", { id: "m", maturity: "explicit" })).status, 403, "explicit needs an ID-checked creator");
  animFake.put("users/mod2", { isAdmin: true });
  assert.equal((await patch("mod2", { id: "m", maturity: "general" })).status, 200);
  assert.equal(animFake.get("animationSeries/m").maturity, "general");
  assert.equal(animFake.get("animationSeries/m").contentRating, "all", "old field kept in step for older app builds");
  assert.ok(animFake.get("animationSeries/m").maturityLockedAt);

  process.stdout.write("content ratings: all checks passed\n");
})().catch((error) => { console.error(error); process.exit(1); });

"use strict";
/**
 * For You ranking (lib/server/feedRanker.ts), the engagement counter route and the For You route,
 * run against the in-memory Firestore. Checks the properties the design promises rather than exact
 * numbers, so weights can be tuned without rewriting the tests.
 */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const FF = loadTs("lib/feedFeatures.ts", {}, {});
const R = loadTs("lib/server/feedRanker.ts", { "@/lib/feedFeatures": FF }, {});
const NOW = Date.parse("2026-11-30T12:00:00Z");
const hoursAgo = (h) => new Date(NOW - h * 3_600_000).toISOString();
let seq = 0;
const post = (o = {}) => ({
  id: o.id ?? `p${++seq}`, uid: o.uid ?? `author${seq}`, createdAt: o.createdAt ?? hoursAgo(5),
  likes: o.likes ?? [], commentCount: 0, viewCount: 0, watchTime: 0, boostLevel: 0, isDraft: false,
  forYouEligible: true, mediaType: "none", hashtags: [], ...o,
});
const likers = (n) => Array.from({ length: n }, (_, i) => `liker${i}`);
const viewer = (o = {}) => ({
  uid: o.uid ?? "v1", following: new Set(o.following ?? []), followedTags: new Set(o.followedTags ?? []),
  interestTags: o.interestTags ?? {}, interestCreators: o.interestCreators ?? {}, seen: new Set(o.seen ?? []),
  hiddenPosts: new Set(o.hiddenPosts ?? []), hiddenCreators: new Set(o.hiddenCreators ?? []),
  features: o.features ?? {}, recent: new Set(o.recent ?? []),
});
const rank = (pool, v = viewer(), o = {}) => R.rankForYou(pool, v, { now: NOW, pageSize: o.pageSize ?? 10, exclude: new Set(o.exclude ?? []) });
const score = (pool, id, v = viewer()) => R.scorePosts(pool, v, NOW).find((s) => s.post.id === id)?.score ?? 0;

// 1. Quality is a rate: few viewers who loved it beat a big audience that didn't.
{
  const loved = post({ id: "loved", viewCount: 40, likes: likers(25), shareCount: 5, commentCount: 6 });
  const ignored = post({ id: "ignored", viewCount: 2000, likes: likers(10) });
  assert.ok(R.engagementRate(loved) > R.engagementRate(ignored) * 3, "engagement per viewer, not raw totals");
  assert.ok(score([loved, ignored], "loved") > score([loved, ignored], "ignored"));
}

// 2. Forged or inflated counters can't exceed one action per unique viewer.
{
  const honest = post({ viewCount: 3, likes: likers(3), shareCount: 3, commentCount: 3 });
  const forged = post({ viewCount: 3, likes: likers(3), shareCount: 1_000_000, commentCount: 1_000_000, bookmarkCount: 1e9 });
  const honestWithSaves = { ...honest, bookmarkCount: 3 };
  assert.equal(R.engagementRate(forged), R.engagementRate(honestWithSaves), "signals are capped at the audience size");
  assert.ok(R.engagementRate(forged) < 15);
  assert.equal(R.uniqueViewersOf(post({ viewCount: 0, likes: likers(4) })), 4, "likers count as viewers");
}

// 3. Every new post gets tested, including unverified first posts, without burying proven posts.
{
  const established = Array.from({ length: 30 }, (_, i) => post({ id: `old${i}`, uid: `vet${i}`, createdAt: hoursAgo(6 + i), viewCount: 200, likes: likers(60) }));
  const fresh = Array.from({ length: 20 }, (_, i) => post({ id: `new${i}`, uid: `newbie${i}`, createdAt: hoursAgo(0.5) }));
  const appearances = new Map();
  let freshSlots = 0, slots = 0;
  for (let i = 0; i < 300; i++) {
    for (const p of rank([...established, ...fresh], viewer({ uid: `viewer${i}` })).posts) {
      slots++;
      if (p.id.startsWith("new")) { freshSlots++; appearances.set(p.id, (appearances.get(p.id) ?? 0) + 1); }
    }
  }
  const shares = fresh.map((p) => (appearances.get(p.id) ?? 0) / 300);
  assert.ok(Math.min(...shares) >= 0.12, `every new post reaches a test audience (lowest ${Math.min(...shares).toFixed(2)})`);
  assert.ok(Math.max(...shares) <= 0.5, `viewers test different new posts (highest ${Math.max(...shares).toFixed(2)})`);
  assert.ok(freshSlots / slots >= 0.25 && freshSlots / slots <= 0.6, `new and proven posts share the page (${(freshSlots / slots).toFixed(2)} of slots are new)`);
  // Once a post has evidence, its audience follows engagement.
  const untested = fresh[0];
  const flopped = { ...untested, viewCount: 400, likes: [] };
  const hit = { ...untested, id: "hit", viewCount: 400, likes: likers(200), shareCount: 60 };
  assert.ok(R.explorationBonus(flopped) < R.explorationBonus(untested) / 5, "exploration fades with evidence");
  assert.ok(score([...established, hit], "hit") > score([...established, flopped], untested.id) * 4);
}

// 4. Verification raises the starting point, never beats real engagement.
{
  const verifiedNew = post({ id: "vnew", isVerified: true, verifiedType: "creator" });
  const plainNew = post({ id: "pnew" });
  assert.ok(R.engagementRate(verifiedNew) > R.engagementRate(plainNew));
  assert.ok(R.explorationBonus(verifiedNew) > R.explorationBonus(plainNew));
  const verifiedFlop = post({ id: "vflop", isVerified: true, verifiedType: "creator", viewCount: 300, likes: likers(3) });
  const plainHit = post({ id: "phit", viewCount: 300, likes: likers(150), shareCount: 40 });
  assert.ok(score([verifiedFlop, plainHit], "phit") > score([verifiedFlop, plainHit], "vflop"));
  assert.equal(R.tierOf({ isFounder: true }), "gold");
  assert.equal(R.tierOf({ isVerified: true, verifiedType: "publisher" }), "purple");
  assert.equal(R.tierOf({}), "none");
}

// 5. Freshness is applied when read, so old posts fade even if nobody touches them.
{
  assert.ok(Math.abs(R.freshness(hoursAgo(48), NOW) - (0.1 + 0.9 * 0.5)) < 1e-9, "48-hour half-life");
  assert.ok(R.freshness(hoursAgo(24 * 30), NOW) < 0.11, "never below the evergreen floor, which keeps small catalogues alive");
  const a = post({ id: "today", createdAt: hoursAgo(2), viewCount: 50, likes: likers(10) });
  const b = post({ id: "lastweek", createdAt: hoursAgo(24 * 7), viewCount: 50, likes: likers(10) });
  assert.ok(score([a, b], "today") > score([a, b], "lastweek") * 3);
}

// 6. Personal: follows, followed tags and on-device interests tilt the ranking; hidden things vanish.
{
  const x = post({ id: "x", uid: "alice", hashtags: ["afrofuturism"], viewCount: 50, likes: likers(10) });
  const y = post({ id: "y", uid: "bob", hashtags: ["romance"], viewCount: 50, likes: likers(10), createdAt: x.createdAt });
  const pool = [x, y];
  const fixedDraw = (v) => [...R.scorePosts(pool, v, NOW).map((s) => s.post.id)];
  assert.ok(score(pool, "x", viewer({ following: ["alice"] })) > score(pool, "x", viewer()) * 1.4, "follows");
  assert.ok(score(pool, "x", viewer({ followedTags: ["afrofuturism"] })) > score(pool, "x", viewer()) * 1.2, "followed hashtags");
  assert.ok(score(pool, "y", viewer({ interestCreators: { bob: -30 } })) < score(pool, "y", viewer()) * 0.6, "negative interest");
  assert.deepEqual(fixedDraw(viewer({ hiddenCreators: ["alice"] })), ["y"], "hidden creators are removed");
  assert.deepEqual(fixedDraw(viewer({ hiddenPosts: ["y"] })), ["x"], "not-interested posts are removed");
  assert.ok(score(pool, "x", viewer({ seen: ["x"] })) < score(pool, "x", viewer()) * 0.1, "already-seen posts sink");
}

// 7. Ineligible, draft, expired and future-dated junk never appears.
{
  const pool = [
    post({ id: "ok" }), post({ id: "draft", isDraft: true }), post({ id: "banned", forYouEligible: false }),
    post({ id: "expired", expiresAt: hoursAgo(1) }), post({ id: "baddate", createdAt: "not a date" }),
  ];
  assert.deepEqual([...rank(pool).posts.map((p) => p.id)], ["ok"]);
}

// 8. Boosts do what's sold ("N× ranking") and stop when they expire.
{
  const p = post({ id: "b", viewCount: 30, likes: likers(5) });
  const base = score([p], "b");
  const boosted = { ...p, boostLevel: 2, boostExpiresAt: new Date(NOW + 3_600_000).toISOString() };
  const expired = { ...p, boostLevel: 3, boostExpiresAt: new Date(NOW - 1000).toISOString() };
  assert.ok(Math.abs(score([boosted], "b") / base - 5) < 1e-9, "Super Boost = 5×");
  assert.equal(score([expired], "b"), base, "an expired boost does nothing");
}

// 9. Variety: no creator back to back, and one prolific creator can't fill the page.
{
  const spammer = Array.from({ length: 12 }, (_, i) => post({ id: `s${i}`, uid: "spammer", viewCount: 100, likes: likers(60) }));
  const others = Array.from({ length: 12 }, (_, i) => post({ id: `o${i}`, uid: `other${i}`, viewCount: 100, likes: likers(20) }));
  const page = rank([...spammer, ...others]).posts;
  assert.equal(page.length, 10);
  for (let i = 1; i < page.length; i++) assert.notEqual(page[i].uid, page[i - 1].uid, "no back-to-back creator");
  assert.ok(page.filter((p) => p.uid === "spammer").length <= 5);
}

// 10. Paging continues without repeats, then reports the end; the order is stable for a viewer.
{
  const pool = Array.from({ length: 25 }, (_, i) => post({ id: `q${i}`, viewCount: 20 + i, likes: likers(i) }));
  const p1 = rank(pool);
  const p2 = rank(pool, viewer(), { exclude: p1.posts.map((p) => p.id) });
  const p3 = rank(pool, viewer(), { exclude: [...p1.posts, ...p2.posts].map((p) => p.id) });
  const all = [...p1.posts, ...p2.posts, ...p3.posts].map((p) => p.id);
  assert.equal(new Set(all).size, 25, "every post exactly once");
  assert.equal(p1.exhausted, false);
  assert.equal(p3.exhausted, true);
  assert.deepEqual(rank(pool).posts.map((p) => p.id), p1.posts.map((p) => p.id), "same viewer, same day, same order");
}

// 11. TikTok-style taste: a viewer who keeps watching anime gets anime, even over somewhat better posts.
{
  const anime = post({ id: "anime", uid: "alice", hashtags: ["anime"], viewCount: 100, likes: likers(15) });
  const other = post({ id: "other", uid: "bob", hashtags: ["cooking"], viewCount: 100, likes: likers(25), createdAt: anime.createdAt });
  const fan = viewer({ features: { "t:anime": 30, "c:alice": 25, "t:manga": 20 } });
  assert.ok(score([anime, other], "other") > score([anime, other], "anime"), "with no taste known, quality wins");
  assert.ok(score([anime, other], "anime", fan) > score([anime, other], "other", fan) * 1.5, "with a known taste, what they're into wins");
  const skipper = viewer({ features: { "t:cooking": -25, "c:bob": -20, "t:anime": 10 } });
  assert.ok(score([anime, other], "other", skipper) < score([anime, other], "other") * 0.4, "what they keep skipping sinks");
  // A brand-new viewer's one or two signals don't swing the feed.
  const newcomer = viewer({ features: { "t:anime": 4 } });
  assert.ok(score([anime, other], "anime", newcomer) < score([anime, other], "anime") * 1.25, "low confidence, small tilt");
  // Sounds and stories count too, not only hashtags and creators.
  const soundy = post({ id: "soundy", soundId: "snd1", viewCount: 100, likes: likers(15) });
  assert.ok(score([soundy], "soundy", viewer({ features: { "s:snd1": 30, "c:zed": 40 } })) > score([soundy], "soundy") * 1.3, "sounds they love");
  const fanart = post({ id: "fanart", taggedSeriesId: "work9", viewCount: 100, likes: likers(15) });
  assert.ok(score([fanart], "fanart", viewer({ features: { "w:work9": 30, "c:zed": 40 } })) > score([fanart], "fanart") * 1.3, "stories they read");
}

// 12. "People who liked what you liked also liked this" (co-engagement over the pool's likes).
{
  const crowd = ["u1", "u2", "u3", "u4", "u5"];
  const seed = post({ id: "seed", uid: "s", likes: ["v1", ...crowd], viewCount: 50 });
  const sameCrowd = post({ id: "same", uid: "c1", likes: crowd, viewCount: 50 });
  const otherCrowd = post({ id: "diff", uid: "c2", likes: ["z1", "z2", "z3", "z4", "z5"], viewCount: 50, createdAt: sameCrowd.createdAt });
  const pool = [seed, sameCrowd, otherCrowd];
  const co = R.coEngagement(pool, viewer());
  assert.ok((co.get("same") ?? 0) > 0.5 && !co.has("diff"), "similarity comes from shared likers");
  assert.ok(score(pool, "same") > score(pool, "diff") * 1.5, "liked-by-your-crowd rises");
  // Signed out works the same from the device's recent engagement.
  const anon = viewer({ uid: undefined, recent: ["seed"] });
  assert.ok(R.coEngagement(pool, anon).get("same") > 0.5, "recent engagement seeds it for guests");
  assert.equal(R.coEngagement(pool, viewer({ uid: "nobody" })).size, 0, "no seeds, no effect");
}

// 13. Discovery: a strong taste doesn't become a bubble; about one slot in five is something new.
{
  const anime = Array.from({ length: 30 }, (_, i) => post({ id: `a${i}`, uid: `animator${i}`, hashtags: ["anime"], viewCount: 100, likes: likers(20) }));
  const fresh = Array.from({ length: 30 }, (_, i) => post({ id: `n${i}`, uid: `maker${i}`, hashtags: ["poetry"], viewCount: 100, likes: likers(30) }));
  const fan = viewer({ features: { "t:anime": 35, "c:animator1": 20, "c:animator2": 20 } });
  const page = rank([...anime, ...fresh], fan, { pageSize: 10 }).posts;
  const outside = page.filter((p) => p.id.startsWith("n")).length;
  assert.ok(outside >= 2 && outside <= 4, `mostly their taste, with room to discover (${outside}/10 new)`);
  assert.equal(page[4].id.startsWith("n"), true, "slot 5 is a discovery slot");
  // Before the device knows anything, there are no forced slots: ranking is quality and exploration.
  const cold = R.diversify(R.scorePosts([...anime, ...fresh], viewer(), NOW), 10, { discover: false });
  assert.equal(cold.length, 10);
}

/* --------------------------------------------- server routes */

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
function harness(initial) {
  const fake = createFakeFirestore(initial);
  const firebaseAdmin = {
    HttpError,
    adminDb: () => fake.db,
    async authenticate(request) {
      const uid = request.headers.get("authorization")?.replace("Bearer ", "");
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
  const mocks = {
    "firebase-admin/firestore": { FieldValue },
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "./firebaseAdmin": firebaseAdmin,
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
  };
  const load = (file) => loadTs(file, mocks, { process: { env: {} }, Response, Request });
  return { fake, engage: load("app/api/feed/engage/route.ts"), forYou: load("app/api/feed/for-you/route.ts") };
}
const req = (uid, body) => new Request("https://test.local/api", {
  method: "POST", headers: { "Content-Type": "application/json", ...(uid ? { Authorization: `Bearer ${uid}` } : {}) }, body: JSON.stringify(body),
});

(async () => {
  // Engagement counters: once per viewer, capped, authors don't count.
  const h = harness({
    "users/author": { displayName: "Author" },
    "users/fan": { displayName: "Fan" },
    "creatorFeed/vid": { uid: "author", createdAt: hoursAgo(1), likes: [], viewCount: 0, videoDuration: 20, mediaType: "video" },
  });
  const send = async (uid, body) => (await h.engage.POST(req(uid, body))).json();
  for (let i = 0; i < 5; i++) await send("fan", { postId: "vid", kind: "view" });
  let p = h.fake.get("creatorFeed/vid");
  assert.equal(p.viewCount, 1, "five views from one person are one view");
  assert.equal(p.uniqueViewers, 1);
  assert.equal((await send("author", { postId: "vid", kind: "view" })).counted, false, "authors don't inflate their own posts");
  for (let i = 0; i < 5; i++) await send("fan", { postId: "vid", kind: "share" });
  for (let i = 0; i < 6; i++) await send("fan", { postId: "vid", kind: "replay" });
  for (let i = 0; i < 4; i++) await send("fan", { postId: "vid", kind: "watch", seconds: 30 });
  p = h.fake.get("creatorFeed/vid");
  assert.equal(p.shareCount, 1);
  assert.equal(p.replayCount, 3, "replays capped per viewer");
  assert.equal(p.watchTime, 60, "watch time capped at 3× a 20s video");
  assert.equal(p.viewCount, 1);
  assert.equal((await h.engage.POST(req("fan", { postId: "vid", kind: "watch", seconds: 500 }))).status, 400);
  assert.equal((await h.engage.POST(req("fan", { postId: "vid", kind: "boost" }))).status, 400);
  assert.equal((await h.engage.POST(req(null, { postId: "vid", kind: "view" }))).status, 401);
  assert.equal((await send("fan", { postId: "missing", kind: "view" })).counted, false);

  // The For You route: works signed out, takes reach badges from the author's account, drops banned authors.
  const f = harness({
    "users/liar": { displayName: "Claims to be the founder" },
    "users/banned": { displayName: "Banned", isBanned: true },
    "users/fan": { following: ["liar"] },
    "creatorFeed/claim": { uid: "liar", createdAt: hoursAgo(1), likes: [], isFounder: true, isVerified: true, verifiedType: "publisher" },
    "creatorFeed/gone": { uid: "banned", createdAt: hoursAgo(1), likes: [] },
  });
  const anon = await (await f.forYou.POST(req(null, {}))).json();
  assert.deepEqual(anon.posts.map((x) => x.id), ["claim"], "banned authors are left out");
  assert.equal(anon.posts[0].isFounder, false, "badges come from the author's real account");
  assert.equal(anon.posts[0].verifiedType, null);
  const fan = await (await f.forYou.POST(req("fan", { exclude: ["claim"] }))).json();
  assert.deepEqual(fan.posts, []);
  assert.equal(fan.exhausted, true);

  // The device's interest model rides along with the request; junk keys are ignored.
  const g = harness({
    "users/alice": {}, "users/bob": {},
    "creatorFeed/pa": { uid: "alice", createdAt: hoursAgo(1), likes: [], hashtags: ["cooking"] },
    "creatorFeed/pb": { uid: "bob", createdAt: hoursAgo(1), likes: [], hashtags: ["anime"] },
  });
  const tasteful = await (await g.forYou.POST(req(null, { interests: { features: { "c:bob": 40, "t:anime": 40, "c:alice": -40, "nonsense key": 99 }, recent: ["pb", "../x"] } }))).json();
  assert.deepEqual(tasteful.posts.map((x) => x.id), ["pb", "pa"], "the viewer's taste orders the page");

  console.log("Feed ranker: taste from the device (creators, tags, sounds, stories), confidence-scaled, co-engagement, discovery slots; rates over totals, capped counters, cold-start testing, tiers as priors, read-time decay, personalisation, boosts, variety, paging; engagement counted once per viewer; badges from real accounts.");
})().catch((e) => { console.error(e); process.exitCode = 1; });

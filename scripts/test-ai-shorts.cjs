"use strict";
// AI Shorts: the feed's third tab. Creators mark a post "Made with AI"; every such post is labelled,
// and AI videos are ranked (same ranker as For You) in their own tab.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");
const read = (p) => fs.readFileSync(p, "utf8");
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

/* ------------------------------------------------------------ what counts */
const { isAiShort, AI_LABEL } = loadTs("lib/aiShorts.ts");
assert.equal(AI_LABEL, "AI-generated");
assert.equal(isAiShort({ aiGenerated: true, mediaType: "video" }), true);
assert.equal(isAiShort({ aiGenerated: true, mediaType: "image" }), false, "photos are labelled but aren't shorts");
assert.equal(isAiShort({ aiGenerated: "true", mediaType: "video" }), false);
assert.equal(isAiShort({ mediaType: "video" }), false);
assert.equal(isAiShort({ aiGenerated: true, mediaType: "video", isDraft: true }), false);
assert.equal(isAiShort(null), false);

/* ---------------------------------------------------------------- wiring */
const feed = read("lib/creatorFeed.ts");
assert.match(feed, /\.\.\.\(aiGenerated \? \{ aiGenerated: true \} : \{\}\)/, "createPost writes the flag only when set");
assert.match(feed, /\.\.\.\(userContext\?\.feed \? \{ feed: userContext\.feed \} : \{\}\)/, "the client asks for the AI tab");
const composer = read("components/feed/PostComposer.tsx");
assert.equal((composer.match(/aiGenerated: aiGenerated \|\| undefined,/g) || []).length, 2, "posts and drafts both keep the choice");
assert.match(composer, /Made with AI/);
assert.match(read("components/feed/TikTokFeedItem.tsx"), /<AiLabel aiGenerated=\{post\.aiGenerated\}/, "labelled in the full-screen feed");
assert.match(read("components/feed/FeedPostCard.tsx"), /<AiLabel aiGenerated=\{post\.aiGenerated\} \/>/, "labelled on cards");
const client = read("components/feed/FeedClient.tsx");
assert.match(client, /type FeedTab = "forYou" \| "following" \| "ai";/);
assert.equal((client.match(/onClick=\{\(\) => setTab\("ai"\)\}/g) || []).length, 2, "tab on desktop and mobile");
assert.match(client, /searchParams\.get\("tab"\) === "ai" \? "ai"/, "/feed?tab=ai deep link");
assert.match(client, /if \(tab === "ai"\) return isAiShort\(p\)/, "live new-post banner only offers AI shorts on the AI tab");
const indexes = JSON.parse(read("firestore.indexes.json")).indexes;
assert.ok(indexes.some((i) => i.collectionGroup === "creatorFeed" && i.fields.length === 2
  && i.fields[0].fieldPath === "aiGenerated" && i.fields[1].fieldPath === "createdAt" && i.fields[1].order === "DESCENDING"),
  "index for the AI pool");

/* ------------------------------------------------------------- the route */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
function harness(initial, { breakAiQuery = false } = {}) {
  const fake = createFakeFirestore(initial);
  let aiQueries = 0;
  const db = breakAiQuery ? new Proxy(fake.db, {
    get(target, prop) {
      if (prop !== "collection") return target[prop];
      return (name) => {
        const col = target.collection(name);
        return new Proxy(col, {
          get(c, p) {
            if (p !== "where") return typeof c[p] === "function" ? c[p].bind(c) : c[p];
            return (field, ...rest) => {
              if (field === "aiGenerated") { aiQueries++; return { orderBy: () => ({ limit: () => ({ get: async () => { throw Object.assign(new Error("FAILED_PRECONDITION: needs an index"), { code: 9 }); } }) }) }; }
              return c.where(field, ...rest);
            };
          },
        });
      };
    },
  }) : fake.db;
  const firebaseAdmin = {
    HttpError,
    adminDb: () => db,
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
  const forYou = loadTs("app/api/feed/for-you/route.ts", mocks, { process: { env: {} }, Response, Request });
  const ask = async (body, uid) => (await forYou.POST(new Request("https://t.local/api/feed/for-you", {
    method: "POST", headers: { "Content-Type": "application/json", ...(uid ? { Authorization: `Bearer ${uid}` } : {}) },
    body: JSON.stringify(body),
  }))).json();
  return { ask, aiQueries: () => aiQueries };
}

const data = {
  "users/maker": { displayName: "Maker", isVerified: true, verifiedType: "creator" },
  "users/human": { displayName: "Human" },
  "users/banned": { displayName: "Banned", isBanned: true },
  "creatorFeed/ai1": { uid: "maker", createdAt: hoursAgo(1), likes: [], mediaType: "video", aiGenerated: true, isFounder: true },
  "creatorFeed/ai2": { uid: "maker", createdAt: hoursAgo(3), likes: [], mediaType: "video", aiGenerated: true },
  "creatorFeed/aiPhoto": { uid: "maker", createdAt: hoursAgo(2), likes: [], mediaType: "image", aiGenerated: true },
  "creatorFeed/real": { uid: "human", createdAt: hoursAgo(1), likes: [], mediaType: "video" },
  "creatorFeed/aiBanned": { uid: "banned", createdAt: hoursAgo(1), likes: [], mediaType: "video", aiGenerated: true },
};

(async () => {
  let h = harness(data);
  let r = await h.ask({ feed: "ai", pageSize: 10 });
  assert.equal(r.success, true);
  assert.equal(JSON.stringify(r.posts.map((p) => p.id).sort()), JSON.stringify(["ai1", "ai2"]), "only AI videos, banned authors dropped");
  const ai1 = r.posts.find((p) => p.id === "ai1");
  assert.equal(ai1.isFounder, false, "badges come from the author's account, not the post");
  assert.equal(ai1.verifiedType, "creator");
  r = await h.ask({ pageSize: 10 });
  assert.ok(r.posts.some((p) => p.id === "real") && r.posts.some((p) => p.id === "ai1"), "For You still mixes everything");
  r = await h.ask({ feed: "ai", pageSize: 10, exclude: ["ai1"] }, "human");
  assert.equal(JSON.stringify(r.posts.map((p) => p.id)), JSON.stringify(["ai2"]), "next page continues");
  r = await h.ask({ feed: "nonsense", pageSize: 10 });
  assert.ok(r.posts.some((p) => p.id === "real"), "unknown feed names fall back to For You");

  // Before the index is built, the tab still works from the main pool.
  h = harness(data, { breakAiQuery: true });
  r = await h.ask({ feed: "ai", pageSize: 10 });
  assert.equal(h.aiQueries(), 1, "tried the indexed query");
  assert.equal(JSON.stringify(r.posts.map((p) => p.id).sort()), JSON.stringify(["ai1", "ai2"]));

  console.log("AI Shorts tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

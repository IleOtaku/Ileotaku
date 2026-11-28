"use strict";
/** The public rating rollup is computed on the server from valid ratings only. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const { ratingRollup, isValidRating } = loadTs("lib/ratingRollup.ts");
assert.deepEqual({ ...ratingRollup([5, 4, 4.5]) }, { averageRating: 4.5, ratingCount: 3 });
assert.deepEqual({ ...ratingRollup([5, 1000000, 4.3, -1, "5", null]) }, { averageRating: 5, ratingCount: 1 }, "forged values never skew the average");
assert.deepEqual({ ...ratingRollup([]) }, { averageRating: 0, ratingCount: 0 });
assert.ok(isValidRating(0.5) && isValidRating(5) && !isValidRating(0) && !isValidRating(5.5) && !isValidRating(2.25));

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fake = createFakeFirestore({
  "series/w/ratings/a": { userId: "a", rating: 5 },
  "series/w/ratings/b": { userId: "b", rating: 3.5 },
  "series/w/ratings/forged": { userId: "forged", rating: 999999 },
  "publishedSeries/w": { authorId: "c", averageRating: 5, ratingCount: 10000 },
});
const route = loadTs("app/api/ratings/recompute/route.ts", {
  "firebase-admin/firestore": { FieldValue },
  "@/lib/server/firebaseAdmin": {
    HttpError,
    adminDb: () => fake.db,
    authenticate: async (req) => { if (!req.headers.get("authorization")) throw new HttpError(401, "Sign in"); return { uid: "u" }; },
    handle: async (fn) => { try { return await fn(); } catch (e) { if (e instanceof HttpError) return Response.json({ success: false }, { status: e.status }); throw e; } },
  },
}, { Response, Request });
const req = (body, auth = true) => new Request("https://t/api", { method: "POST", headers: auth ? { authorization: "Bearer x" } : {}, body: JSON.stringify(body) });

(async () => {
  assert.equal((await route.POST(req({ seriesId: "w" }, false))).status, 401);
  assert.equal((await route.POST(req({ seriesId: "../x" }))).status, 400);
  const res = await (await route.POST(req({ seriesId: "w" }))).json();
  assert.equal(res.averageRating, 4.25);
  assert.equal(res.ratingCount, 2);
  assert.deepEqual({ a: fake.get("publishedSeries/w").averageRating, c: fake.get("publishedSeries/w").ratingCount }, { a: 4.25, c: 2 }, "forged rollup on publishedSeries is overwritten with the truth");
  assert.equal(fake.get("series/w").averageRating, 4.25);
  // Unapproved works (no publishedSeries doc) only get the series rollup.
  fake.put("series/pending/ratings/a", { userId: "a", rating: 4 });
  await route.POST(req({ seriesId: "pending" }));
  assert.equal(fake.get("publishedSeries/pending"), undefined);
  assert.equal(fake.get("series/pending").ratingCount, 1);
  assert.match(fs.readFileSync("lib/firestore.ts", "utf8"), /\/api\/ratings\/recompute/, "the client asks the server instead of writing the rollup");
  console.log("Rating rollup: server-computed from valid half-star ratings only; forged values and rollups are ignored.");
})().catch((e) => { console.error(e); process.exitCode = 1; });

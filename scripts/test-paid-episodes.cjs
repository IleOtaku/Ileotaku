"use strict";
// Paid animation episodes (docs/paid-episodes.md): pricing rules, Cloudinary protected delivery
// (rename to "authenticated", signed expiring links), and the REAL episodes / unlock / playback /
// watch routes run against an in-memory Firestore: who pays, who watches free, the creator's ledger
// entry, retries that never double-charge, and that a protected video never leaks a public link.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

/* ---------------------------------------------------------------- pricing rules */
const paid = loadTs("lib/paidMedia.ts");
const creator = { isCreator: true, isVerified: true, verifiedType: "creator", monetized: true };
const unmonetised = { ...creator, monetized: false };
assert.equal(paid.episodePrice(1, 10, creator), 0, "the first episode is always free");
assert.equal(paid.episodePrice(2, 10, creator), 10);
assert.equal(paid.episodePrice(2, 10, unmonetised), 0, "no monetisation, no price");
assert.equal(paid.episodePrice(2, 10, { ...creator, isVerified: false, verifiedType: null }), 0, "no creator badge, no price");
assert.equal(paid.episodePrice(2, 31, creator), 0, "over the cap fails free");
assert.equal(paid.episodePrice(2, 2.5, creator), 0, "fractions fail free");
assert.equal(paid.episodePrice(2, "10", creator), 0, "strings fail free");
assert.equal(paid.shortPartPrice(2, 10, creator), 10);
assert.equal(paid.shortPartPrice(2, 11, creator), 0, "parts cap at 10");
assert.equal(paid.priceProblem("episode", 2, 0, unmonetised), null, "anyone can make an episode free");
assert.match(paid.priceProblem("episode", 2, 5, unmonetised), /monetisation/);
assert.match(paid.priceProblem("episode", 1, 5, creator), /first episode/);
assert.match(paid.priceProblem("episode", 2, 31, creator), /1 to 30/);
assert.equal(paid.priceProblem("episode", 3, 30, creator), null);
assert.equal(paid.episodeUnlockId("s1", "e2"), "anim:s1:e2");
assert.equal(paid.shortUnlockId("p9"), "short:p9");
assert.equal(paid.coinsLabel(1), "1 coin");
assert.equal(paid.coinsLabel(5), "5 coins");

/* ---------------------------------------------------------------- protected delivery */
const video = loadTs("lib/server/protectedVideo.ts", { "./firebaseAdmin": { HttpError } }, { process: { env: {} }, URLSearchParams, Buffer });
const creds = { cloud: "demo", key: "k123", secret: "s3cret" };
assert.throws(() => video.cloudCredentials({}), (e) => e.status === 503, "not configured → 503, never an unsigned link");
same(video.cloudCredentials({ NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "k", CLOUDINARY_API_SECRET: "s" }), { cloud: "demo", key: "k", secret: "s" });
assert.equal(video.signParams({ b: "2", a: "1" }, "x"), createHash("sha1").update("a=1&b=2x").digest("hex"), "sorted params + secret, SHA-1");

(async () => {
  // Already private: nothing is renamed.
  let calls = [];
  const fetchPrivate = async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => ({ format: "MP4", type: "authenticated" }) }; };
  same(await video.protectVideo("animations/u/s/ep2", creds, fetchPrivate), { format: "mp4" });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /resources\/video\/authenticated\/animations\/u\/s\/ep2$/);

  // Public: renamed upload → authenticated with CDN invalidation, signed.
  calls = [];
  const fetchPublic = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("/resources/")) return { ok: false, json: async () => ({}) };
    return { ok: true, json: async () => ({ type: "authenticated", format: "webm" }) };
  };
  same(await video.protectVideo("animations/u/s/ep2", creds, fetchPublic, 1_700_000_000_000), { format: "webm" });
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /\/video\/rename$/);
  const sent = Object.fromEntries(new URLSearchParams(calls[1].init.body.toString()));
  assert.equal(sent.type, "upload");
  assert.equal(sent.to_type, "authenticated");
  assert.equal(sent.invalidate, "true");
  assert.equal(sent.overwrite, "false");
  assert.equal(sent.api_key, "k123");
  const { api_key: _k, signature, ...signed } = sent;
  assert.equal(signature, video.signParams(signed, "s3cret"), "rename request is signed");
  assert.ok(!JSON.stringify(sent).includes("s3cret"), "the secret is never sent");

  // A failed rename is an error, not a silently public paid video.
  await assert.rejects(video.protectVideo("a/b", creds, async (url) => url.includes("/resources/") ? { ok: false } : { ok: false }), (e) => e.status === 502);
  await assert.rejects(video.protectVideo("a/b", creds, async (url) => url.includes("/resources/") ? { ok: false } : { ok: true, json: async () => ({ type: "upload" }) }), (e) => e.status === 502);
  await assert.rejects(video.protectVideo("../etc", creds, fetchPublic), (e) => e.status === 400);

  // Signed links expire.
  const link = video.signedVideoLink("animations/u/s/ep2", "mp4", creds, 1_700_000_000_000, 3600);
  const u = new URL(link.url);
  assert.equal(u.origin + u.pathname, "https://api.cloudinary.com/v1_1/demo/video/download");
  assert.equal(u.searchParams.get("type"), "authenticated");
  assert.equal(u.searchParams.get("expires_at"), String(1_700_000_000 + 3600));
  assert.equal(link.expiresAt, new Date((1_700_000_000 + 3600) * 1000).toISOString());
  const q = Object.fromEntries(u.searchParams);
  const { api_key: _a, signature: sig, ...rest } = q;
  assert.equal(sig, video.signParams(rest, "s3cret"));
  assert.ok(!link.url.includes("s3cret"));
  assert.throws(() => video.signedVideoLink("", "mp4", creds), (e) => e.status === 404);

  assert.equal(video.publicIdFromVideoUrl("https://res.cloudinary.com/demo/video/upload/v1712345678/feed/u1/clip.mp4", "demo"), "feed/u1/clip");
  assert.equal(video.publicIdFromVideoUrl("https://res.cloudinary.com/demo/video/upload/q_auto/c_limit,w_720/v17/feed/u1/clip.mp4?x=1", "demo"), "feed/u1/clip");
  assert.equal(video.publicIdFromVideoUrl("https://res.cloudinary.com/other/video/upload/v1/a.mp4", "demo"), null, "another account's video is refused");
  assert.equal(video.publicIdFromVideoUrl("https://evil.example/video/upload/v1/a.mp4", "demo"), null);

  /* ---------------------------------------------------------------- the routes */
  const DAY = 86_400_000;
  const old = new Date(Date.now() - 60 * DAY).toISOString();
  const fake = createFakeFirestore({
    // 1,000 Purchased Coins bought for ₦4,375; ₦4,000 kept after VAT and the Paystack fee.
    "users/fan": { displayName: "Fan", coins: 1_000, paidCoins: 1_000, bonusCoins: 0, createdAt: old },
    "coinWalletControls/fan": { pricedPaidCoins: 1_000, paidCoinCostBasisNGN: 4_375, paidCoinNetBasisNGN: 4_000 },
    "users/broke": { displayName: "Broke", coins: 3, paidCoins: 3, bonusCoins: 0, createdAt: old },
    "coinWalletControls/broke": { pricedPaidCoins: 3, paidCoinCostBasisNGN: 13, paidCoinNetBasisNGN: 12 },
    "users/founder": { isFounder: true, coins: 0 },
    "users/teen": { coins: 0, birthDate: new Date(Date.now() - 15 * 365 * DAY).toISOString().slice(0, 10) },
    "users/ada": { displayName: "Ada", ...creator, createdAt: old },
    "creatorMonetization/ada": { status: "active" },
    "users/bisi": { displayName: "Bisi", isCreator: true, isVerified: true, verifiedType: "creator", createdAt: old },
    "animationSeries/s1": { status: "approved", authorId: "ada", source: "creator", title: "Orun", maturity: "general" },
    "animationSeries/s1/episodes/e1": { status: "approved", episodeNumber: 1, videoUrl: "https://res.cloudinary.com/demo/video/upload/v1/animations/ada/s1/e1.mp4", publicId: "animations/ada/s1/e1" },
    "animationSeries/s1/episodes/e2": { status: "approved", episodeNumber: 2, videoUrl: "https://res.cloudinary.com/demo/video/upload/v1/animations/ada/s1/e2.mp4", publicId: "animations/ada/s1/e2" },
    "animationSeries/s1/episodes/e3": { status: "pending", episodeNumber: 3, videoUrl: "https://res.cloudinary.com/demo/video/upload/v1/animations/ada/s1/e3.mp4", publicId: "animations/ada/s1/e3" },
    "animationSeries/s2": { status: "approved", authorId: "bisi", source: "creator", title: "Free", maturity: "general" },
    "animationSeries/s2/episodes/e2": { status: "approved", episodeNumber: 2, protected: true, coins: 8, deliveryFormat: "mp4", videoUrl: "x", publicId: "animations/bisi/s2/e2" },
    "animationSeries/m1": { status: "approved", authorId: "ada", source: "creator", title: "Night", maturity: "mature" },
    "animationSeries/m1/episodes/e2": { status: "approved", episodeNumber: 2, protected: true, coins: 5, deliveryFormat: "mp4", videoUrl: "x", publicId: "animations/ada/m1/e2" },
  });
  const authenticate = async (request) => {
    const uid = (request.headers.get("authorization") || "").replace("Bearer ", "");
    if (!uid) throw new HttpError(401, "Please sign in again.");
    const profile = fake.get("users/" + uid);
    if (!profile) throw new HttpError(403, "Account not found.");
    return { uid, profile };
  };
  const handle = async (fn) => {
    try { return await fn(); } catch (e) { if (!(e instanceof HttpError)) throw e; return Response.json({ success: false, message: e.message }, { status: e.status }); }
  };
  const firebaseAdmin = { HttpError, adminDb: () => fake.db, authenticate, handle };
  let renames = 0;
  const cloudFetch = async (url) => {
    if (url.includes("/resources/")) return { ok: false, json: async () => ({}) };
    renames++;
    return { ok: true, json: async () => ({ type: "authenticated", format: "mp4" }) };
  };
  const env = { NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "k123", CLOUDINARY_API_SECRET: "s3cret" };
  const mocks = {
    "@/lib/server/firebaseAdmin": firebaseAdmin, "./firebaseAdmin": firebaseAdmin,
    "firebase-admin/firestore": { FieldValue }, "server-only": {},
  };
  const globals = { process: { env }, Response, Request, URL, URLSearchParams, Buffer, fetch: cloudFetch };
  const episodes = loadTs("app/api/animation/episodes/route.ts", mocks, globals);
  const unlock = loadTs("app/api/animation/unlock/route.ts", mocks, globals);
  const playback = loadTs("app/api/animation/playback/route.ts", mocks, globals);
  const watch = loadTs("app/api/animation/watch/route.ts", mocks, globals);

  const req = (path, who, body, method = "POST") => new Request("https://t.local" + path, {
    method, headers: { ...(who ? { authorization: "Bearer " + who } : {}), "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = async (res, status) => { const j = await res.json(); assert.equal(res.status, status, JSON.stringify(j)); return j; };
  const list = async (series, who) => (await json(await episodes.GET(req(`/api/animation/episodes?seriesId=${series}`, who, null, "GET")), 200)).episodes;
  const price = (who, body) => episodes.PATCH(req("/api/animation/episodes", who, { seriesId: "s1", ...body }, "PATCH"));

  // Pricing: creator only, approved only, never the first episode, monetised only.
  await json(await price("fan", { episodeId: "e2", coins: 5 }), 403);
  await json(await price("ada", { episodeId: "e3", coins: 5 }), 400);
  await json(await price("ada", { episodeId: "e1", coins: 5 }), 400);
  await json(await price("ada", { episodeId: "e2", coins: 31 }), 400);
  assert.equal(renames, 0, "nothing protected by a refused price");
  await json(await price("ada", { episodeId: "e2", coins: 6 }), 200);
  assert.equal(renames, 1, "first price switches the video to private delivery");
  let ep2 = fake.get("animationSeries/s1/episodes/e2");
  assert.equal(ep2.protected, true);
  assert.equal(ep2.coins, 6);
  assert.equal(ep2.deliveryFormat, "mp4");
  await json(await price("ada", { episodeId: "e2", coins: 4 }), 200);
  assert.equal(renames, 1, "changing the price doesn't rename again");
  await json(await price("bisi", { seriesId: "s2", episodeId: "e2", coins: 3 }), 400);

  // The public list: a protected episode carries no stream and no file, only its price.
  let eps = await list("s1");
  const e1 = eps.find((e) => e.id === "e1");
  let e2 = eps.find((e) => e.id === "e2");
  assert.ok(e1.playback, "free episode streams as before");
  assert.equal(e1.access, "free");
  assert.equal(e2.playback, null);
  assert.equal(e2.price, 4);
  assert.equal(e2.access, "locked");
  assert.ok(!("videoUrl" in e2) && !("publicId" in e2) && !("deliveryFormat" in e2), "no original file in public responses");
  assert.ok(!JSON.stringify(e2).includes("res.cloudinary.com/demo/video/upload"), "no public link, even in the thumbnail");
  assert.equal((await list("s1", "founder")).find((e) => e.id === "e2").access, "complimentary");
  // An unmonetised creator's stored price reads free.
  const free = (await list("s2", "fan"))[0];
  assert.equal(free.price, 0);
  assert.equal(free.access, "free");

  // Playback: locked until unlocked.
  let res = await playback.POST(req("/api/animation/playback", null, { seriesId: "s1", episodeId: "e2" }));
  assert.equal((await json(res, 401)).price, 4);
  res = await playback.POST(req("/api/animation/playback", "fan", { seriesId: "s1", episodeId: "e2" }));
  assert.equal((await json(res, 402)).locked, true);
  const own = await json(await playback.POST(req("/api/animation/playback", "ada", { seriesId: "s1", episodeId: "e2" })), 200);
  assert.match(own.playback.file, /^https:\/\/api\.cloudinary\.com\/v1_1\/demo\/video\/download\?/, "the creator watches their own");
  assert.equal(own.playback.hls, null);
  await json(await playback.POST(req("/api/animation/playback", "fan", { seriesId: "s1", episodeId: "e1" })), 400);
  const freeLink = await json(await playback.POST(req("/api/animation/playback", "fan", { seriesId: "s2", episodeId: "e2" })), 200);
  assert.equal(freeLink.access, "free", "a protected but free episode still plays through a signed link");

  // Unlock with coins: 4 Purchased Coins, the creator earns 70% of their ₦16 net = ₦11.20.
  await json(await unlock.POST(req("/api/animation/unlock", "broke", { seriesId: "s1", episodeId: "e2", method: "coins" })), 402);
  assert.equal(fake.get("users/broke").coins, 3, "a refusal spends nothing");
  await json(await unlock.POST(req("/api/animation/unlock", "fan", { seriesId: "s1", episodeId: "e3", method: "coins" })), 404);
  const done = await json(await unlock.POST(req("/api/animation/unlock", "fan", { seriesId: "s1", episodeId: "e2", method: "coins" })), 200);
  assert.equal(done.access, "unlocked");
  assert.equal(fake.get("users/fan").coins, 996);
  const unlockDoc = fake.get("users/fan/unlocked/anim:s1:e2");
  assert.equal(unlockDoc.unlockedVia, "coins");
  assert.equal(unlockDoc.coinsSpent, 4);
  const entries = fake.paths("creatorBalances/ada/ledgerEntries/").map((p) => fake.get(p));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].type, "episode_unlock");
  assert.equal(entries[0].amountKobo, 1_120);
  assert.equal(entries[0].refs.workId, "s1");
  assert.ok(!JSON.stringify(entries[0]).includes("fan"), "the viewer is never named on the creator's ledger");
  const txs = fake.paths("users/fan/transactions/").map((p) => fake.get(p));
  assert.equal(txs.length, 1);
  assert.equal(txs[0].category, "episode_unlock");
  assert.equal(txs[0].amount, -4);

  // Retrying never charges twice; owners and complimentary viewers are never charged.
  const again = await json(await unlock.POST(req("/api/animation/unlock", "fan", { seriesId: "s1", episodeId: "e2", method: "coins" })), 200);
  assert.equal(again.alreadyUnlocked, true);
  assert.equal(fake.get("users/fan").coins, 996);
  assert.equal(fake.paths("creatorBalances/ada/ledgerEntries/").length, 1);
  assert.equal((await json(await unlock.POST(req("/api/animation/unlock", "founder", { seriesId: "s1", episodeId: "e2" })), 200)).access, "complimentary");
  assert.equal((await json(await unlock.POST(req("/api/animation/unlock", "ada", { seriesId: "s1", episodeId: "e2" })), 200)).access, "owner");
  assert.equal(fake.paths("creatorBalances/ada/ledgerEntries/").length, 1);

  // Credits need a paying Platinum membership.
  await json(await unlock.POST(req("/api/animation/unlock", "broke", { seriesId: "s1", episodeId: "e2", method: "credits" })), 403);

  // Unlocked: a fresh signed link each time, and the list says so.
  const mine = await json(await playback.POST(req("/api/animation/playback", "fan", { seriesId: "s1", episodeId: "e2" })), 200);
  assert.equal(mine.access, "unlocked");
  assert.ok(Date.parse(mine.expiresAt) > Date.now());
  e2 = (await list("s1", "fan")).find((e) => e.id === "e2");
  assert.equal(e2.access, "unlocked");

  // Age ratings still apply before any money moves.
  await json(await unlock.POST(req("/api/animation/unlock", "teen", { seriesId: "m1", episodeId: "e2", method: "coins" })), 403);
  await json(await playback.POST(req("/api/animation/playback", "teen", { seriesId: "m1", episodeId: "e2" })), 403);

  // A paid episode's watches don't also draw on the Platinum pool.
  fake.put("animationWatchSessions/fan_s1_e2", { viewerUid: "fan", creatorUid: "ada", seriesId: "s1", episodeId: "e2",
    startedAt: Date.now() - 60_000, period: new Date().toISOString().slice(0, 7), expiresAt: Date.now() + 3_600_000 });
  await json(await watch.POST(req("/api/animation/watch", "fan", { seriesId: "s1", episodeId: "e2", action: "complete" })), 200);
  const receipt = fake.get(`animationWatchReceipts/fan_s1_e2_${new Date().toISOString().slice(0, 7)}`);
  assert.equal(receipt.paidEpisode, true);
  assert.equal(receipt.isPlatinum, false);

  process.stdout.write("paid episodes: all checks passed\n");
})().catch((error) => { console.error(error); process.exit(1); });

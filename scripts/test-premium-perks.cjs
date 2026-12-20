"use strict";
/** Platinum and Oba perks: who viewed your profile, scheduled-message caps, listen mode, ghost mode. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const FUTURE = "2099-01-01T00:00:00.000Z";
const PROFILES = {
  free: { displayName: "Fola" },
  plat: { displayName: "Pat", isPlatinum: true, platinumUntil: FUTURE },
  oba: { displayName: "Oba", obaUntil: FUTURE },
  ada: { displayName: "Ada" },
};

function harness() {
  const fake = createFakeFirestore({
    ...Object.fromEntries(Object.entries(PROFILES).map(([uid, p]) => [`users/${uid}`, p])),
    "profileVisits/free/visitors/ada": { visitorUid: "ada", visitedAt: new Date().toISOString(), isAnonymous: false },
    "profileVisits/plat/visitors/ada": { visitorUid: "ada", visitedAt: new Date().toISOString(), isAnonymous: false },
    "conversations/c1": { participants: ["free", "plat", "oba", "ada"], unreadCounts: {} },
  });
  const pushes = [];
  const firebaseAdmin = {
    HttpError, adminDb: () => fake.db,
    async authenticate(req) { const uid = req.headers.get("authorization")?.replace("Bearer ", ""); if (!uid) throw new HttpError(401, "Sign in"); return { uid, profile: fake.get(`users/${uid}`) ?? {} }; },
    async handle(fn) { try { return await fn(); } catch (e) { if (e instanceof HttpError) return Response.json({ message: e.message }, { status: e.status }); throw e; } },
  };
  const mocks = {
    "firebase-admin/firestore": { FieldValue, Timestamp: { now: () => new Date().toISOString(), fromMillis: (ms) => new Date(ms).toISOString() } },
    "firebase-admin/messaging": { getMessaging: () => ({ sendEachForMulticast: async () => ({}) }) },
    "@/lib/server/firebaseAdmin": firebaseAdmin, "./firebaseAdmin": firebaseAdmin,
    "@/lib/server/noticePush": { pushNotice: async (uid, id, notice) => pushes.push({ uid, notice }) },
    "./nativePush": { sendNativePush: async () => Response.json({ success: true }) },
  };
  const globals = { Response, Request };
  return { fake, pushes, visitors: loadTs("app/api/profile/visitors/route.ts", mocks, globals), scheduled: loadTs("app/api/dms/scheduled/route.ts", mocks, globals) };
}
const call = (handler, uid, body, method = "POST") => handler(new Request("https://x.test/api", {
  method, headers: { "Content-Type": "application/json", ...(uid ? { Authorization: "Bearer " + uid } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
}));

(async () => {
  // Who viewed your profile: free accounts get the count and times, never who.
  {
    const h = harness();
    const free = await (await call(h.visitors.GET, "free", null, "GET")).json();
    assert.equal(free.locked, true);
    assert.equal(free.weeklyCount, 1);
    assert.equal(free.visitors.length, 1);
    assert.equal(free.visitors[0].locked, true);
    assert.doesNotMatch(JSON.stringify(free), /ada/, "A free account never receives a visitor's id.");
    const plat = await (await call(h.visitors.GET, "plat", null, "GET")).json();
    assert.equal(plat.locked, false);
    assert.equal(plat.visitors[0].visitorUid, "ada");

    // The visit notification names the visitor only for members.
    assert.equal((await call(h.visitors.POST, "plat", { profileUid: "free" })).status, 200);
    assert.equal((await call(h.visitors.POST, "ada", { profileUid: "oba" })).status, 200);
    const toFree = h.pushes.find((p) => p.uid === "free").notice, toOba = h.pushes.find((p) => p.uid === "oba").notice;
    assert.match(toFree.body, /^Someone viewed your profile\. See who with Platinum\.$/);
    assert.equal(toFree.actionURL, "/pricing");
    assert.match(toOba.body, /^Ada viewed your profile$/, "Oba includes Platinum.");
  }

  // Scheduled messages waiting at once: free 3, Platinum 50, Oba 200.
  {
    const h = harness();
    const sendAt = new Date(Date.now() + 3600_000).toISOString();
    const schedule = (uid) => call(h.scheduled.POST, uid, { conversationId: "c1", text: "later", sendAt });
    for (let i = 0; i < 3; i++) assert.equal((await schedule("free")).status, 200);
    const blocked = await schedule("free");
    assert.equal(blocked.status, 429);
    assert.match((await blocked.json()).message, /Free accounts can have 3 .*Platinum lets you schedule up to 50/);
    for (let i = 0; i < 4; i++) assert.equal((await schedule("plat")).status, 200, "Platinum isn't held to the free cap.");
    const oba = loadTs("lib/oba.ts");
    assert.equal([oba.MEMBERSHIP_LIMITS.free.scheduled, oba.MEMBERSHIP_LIMITS.platinum.scheduled, oba.MEMBERSHIP_LIMITS.oba.scheduled].join(), "3,50,200");
  }

  // Listen mode: speech is split into sentence-sized pieces, nothing lost.
  {
    const { speechChunks } = loadTs("lib/speech.ts");
    const text = "First sentence here. Second one! A third, with \"quotes.\" " + "word ".repeat(80).trim() + ".";
    const chunks = speechChunks(text, 120);
    assert.ok(chunks.length > 2);
    assert.ok(chunks.every((c) => c.length <= 120), "No piece longer than the limit.");
    assert.equal(chunks.join(" ").replace(/\s+/g, ""), text.replace(/\s+/g, ""), "Every word is still spoken, in order.");
    assert.equal(speechChunks("   ").length, 0);
    const reader = fs.readFileSync("components/reader/ProseReaderClient.tsx", "utf8");
    assert.match(reader, /<ReadAloudButton[\s\S]*member=\{platinumActiveNow\(profile\)\}/, "Listen mode is a Platinum perk.");
  }

  // Ghost mode: only an Oba member who turned it on skips the viewer list.
  {
    const stories = loadTs("lib/stories.ts", { "firebase/firestore": {}, "./firebase": {}, "./errorLogger": { logError: async () => {} } });
    assert.equal(stories.shouldRecordStoryView({ ghostStoryViews: true, obaUntil: FUTURE }), false);
    assert.equal(stories.shouldRecordStoryView({ ghostStoryViews: true, obaUntil: "2000-01-01T00:00:00.000Z" }), true, "Lapsed Oba records views again.");
    assert.equal(stories.shouldRecordStoryView({ ghostStoryViews: true, isPlatinum: true, platinumUntil: FUTURE }), true, "Ghost mode is Oba, not Platinum.");
    assert.equal(stories.shouldRecordStoryView(null), true);
    assert.match(fs.readFileSync("components/stories/StoryViewer.tsx", "utf8"), /if \(!shouldRecordStoryView\(profile\)\) return;/);
  }

  console.log("Premium perks tests passed.");
})().catch((error) => { console.error(error); process.exit(1); });

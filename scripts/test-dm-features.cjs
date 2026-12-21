"use strict";
/** View-once text, scheduled DMs and the GitHub-signed delivery job. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const seed = () => createFakeFirestore({
  "users/ada": { displayName: "Ada" }, "users/bo": { displayName: "Bo" }, "users/cy": { displayName: "Cy" }, "users/eve": { displayName: "Eve" },
  "conversations/c1": { participants: ["ada", "bo"], participantNames: { ada: "Ada", bo: "Bo" }, unreadCounts: {} },
  "conversations/c1/messages/m0": { senderId: "bo", text: "hey", createdAt: "2026-12-01T00:00:00.000Z" },
  "conversations/g1": { type: "group", name: "Crew", participants: ["ada", "bo", "cy"], participantNames: { ada: "Ada" }, unreadCounts: {} },
  "conversations/fresh": { participants: ["ada", "eve"], unreadCounts: {} },
});
function app(fake, env = {}) {
  const pushes = [];
  const firebaseAdmin = {
    HttpError, adminDb: () => fake.db,
    async authenticate(req) { const uid = req.headers.get("authorization")?.replace("Bearer ", ""); if (!uid) throw new HttpError(401, "Sign in"); return { uid, profile: {} }; },
    async handle(fn) { try { return await fn(); } catch (e) { if (e instanceof HttpError) return Response.json({ message: e.message }, { status: e.status }); throw e; } },
  };
  const mocks = {
    "firebase-admin/firestore": { FieldValue }, "@/lib/server/firebaseAdmin": firebaseAdmin, "./firebaseAdmin": firebaseAdmin,
    "./nativePush": { sendNativePush: async (input) => { pushes.push(input); return Response.json({ success: true }); } },
    "@/lib/server/dueSweep": { sweepScheduledSoon: () => false },
  };
  const globals = { Response, Request, process: { env } };
  return {
    pushes, mocks,
    store: loadTs("app/api/dms/private-text/route.ts", mocks, globals),
    open: loadTs("app/api/dms/private-text/open/route.ts", mocks, globals),
    scheduled: loadTs("app/api/dms/scheduled/route.ts", mocks, globals),
    release: loadTs("app/api/dms/scheduled/release/route.ts", mocks, globals),
    cron: loadTs("app/api/cron/scheduled-messages/route.ts", { ...mocks, "@/lib/server/githubOidc": { bearerMatches: (h, s) => !!s && h === "Bearer " + s, verifyGithubWorkflow: async () => false } }, globals),
    lib: loadTs("lib/server/scheduledMessages.ts", mocks, globals),
    delivery: loadTs("lib/server/dmDelivery.ts", mocks, globals),
  };
}
// Installed apps send React Native's default agent ("lOtaku/<version>"), no client header.
const call = (handler, uid, body, method = "POST", query = "", client = "app") => handler(new Request("https://x.test/api" + query, {
  method, headers: { "Content-Type": "application/json", "User-Agent": client === "app" ? "lOtaku/0.14.1" : "Mozilla/5.0 (Linux; Android 14) Chrome/131", ...(uid ? { Authorization: "Bearer " + uid } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
}));
const json = async (r) => ({ status: r.status, body: await r.json() });

(async () => {
  // ── View-once text ────────────────────────────────────────────────────────────────────
  {
    const fake = seed(), a = app(fake);
    assert.equal((await call(a.store.POST, "eve", { conversationId: "c1", messageId: "n1", text: "secret" })).status, 403, "only participants");
    assert.equal((await call(a.store.POST, "ada", { conversationId: "c1", messageId: "n1", text: "  meet at 6  " })).status, 200);
    assert.equal(fake.get("privateTexts/c1__n1").text, "meet at 6");
    assert.equal((await call(a.store.POST, "bo", { conversationId: "c1", messageId: "n1", text: "hijack" })).status, 409, "nobody else can claim the id");
    // The app then writes the message itself (rules force empty text).
    fake.put("conversations/c1/messages/n1", { senderId: "ada", text: "", privateText: true, viewSettings: { mode: "view_once", viewCount: 0 }, createdAt: new Date().toISOString() });
    assert.equal((await call(a.store.POST, "ada", { conversationId: "c1", messageId: "n1", text: "changed words" })).status, 409, "sent words can't be swapped");
    assert.equal((await call(a.store.POST, "ada", { conversationId: "c1", messageId: "n1", text: "meet at 6" })).status, 200, "a retry with the same words is fine");

    const mine = await json(await call(a.open.POST, "ada", { conversationId: "c1", messageId: "n1" }));
    assert.equal(mine.body.text, "meet at 6", "the sender can see their own words");
    assert.equal(fake.get("conversations/c1/messages/n1").viewSettings.viewCount, 0, "without spending a view");
    assert.equal((await call(a.open.POST, "ada", { conversationId: "c1", messageId: "n1" }, "POST", "", "web")).status, 200, "the sender can read their own on the website");
    const onWeb = await json(await call(a.open.POST, "bo", { conversationId: "c1", messageId: "n1" }, "POST", "", "web"));
    assert.equal(onWeb.status, 403, "a view-once text never opens on the website");
    assert.match(onWeb.body.message, /only in the IleOtaku app/);
    assert.equal(fake.get("conversations/c1/messages/n1").viewSettings.viewCount, 0, "and the website doesn't spend the view");
    assert.ok(fake.get("privateTexts/c1__n1"), "the words are still there for the app");
    const seen = await json(await call(a.open.POST, "bo", { conversationId: "c1", messageId: "n1" }));
    assert.equal(seen.status, 200); assert.equal(seen.body.text, "meet at 6");
    assert.equal(fake.get("conversations/c1/messages/n1").viewSettings.viewCount, 1);
    assert.ok(fake.get("conversations/c1/messages/n1/privateViewReceipts/bo"));
    assert.equal(fake.get("privateTexts/c1__n1"), undefined, "once everyone has seen a view-once text, the words are gone");
    assert.equal((await call(a.open.POST, "bo", { conversationId: "c1", messageId: "n1" })).status, 410);
    assert.equal((await call(a.open.POST, "eve", { conversationId: "c1", messageId: "n1" })).status, 403);
    assert.equal((await call(a.open.POST, "bo", { conversationId: "c1", messageId: "m0" })).status, 404, "ordinary messages aren't opened here");

    // Shared view limit in a group: two opens in total, then gone.
    fake.put("privateTexts/g1__n2", { senderId: "ada", text: "two looks" });
    fake.put("conversations/g1/messages/n2", { senderId: "ada", text: "", privateText: true, viewSettings: { mode: "multi_view", maxViews: 2, viewCount: 0 } });
    assert.equal((await call(a.open.POST, "bo", { conversationId: "g1", messageId: "n2" })).status, 200);
    assert.ok(fake.get("privateTexts/g1__n2"), "one look left");
    assert.equal((await call(a.open.POST, "cy", { conversationId: "g1", messageId: "n2" })).status, 200);
    assert.equal(fake.get("privateTexts/g1__n2"), undefined);
    assert.equal((await call(a.open.POST, "bo", { conversationId: "g1", messageId: "n2" })).status, 410);

    // Timer starts at the first open and then runs out.
    fake.put("privateTexts/c1__n3", { senderId: "ada", text: "five minutes" });
    fake.put("conversations/c1/messages/n3", { senderId: "ada", text: "", privateText: true, viewSettings: { mode: "timed", deleteAfterMinutes: 5, viewCount: 0, firstOpenedAt: new Date(Date.now() - 6 * 60000).toISOString() } });
    assert.equal((await call(a.open.POST, "bo", { conversationId: "c1", messageId: "n3" })).status, 410);
  }

  // ── Server delivery: same rules as the app's send ────────────────────────────────────────
  {
    const fake = seed(), a = app(fake);
    const sent = await a.delivery.deliverDM(fake.db, { conversationId: "c1", senderId: "ada", messageId: "d1", text: " hi " });
    assert.deepEqual(sent.recipients, ["bo"]);
    assert.equal(fake.get("conversations/c1/messages/d1").text, "hi");
    assert.equal(fake.get("conversations/c1").unreadCounts.bo, 1);
    assert.equal(fake.get("conversations/c1").lastMessage, "hi");
    assert.equal(await a.delivery.deliverDM(fake.db, { conversationId: "c1", senderId: "ada", messageId: "d1", text: "hi" }), null, "idempotent per id");
    assert.equal(fake.get("conversations/c1").unreadCounts.bo, 1);
    await a.delivery.deliverDM(fake.db, { conversationId: "c1", senderId: "ada", messageId: "d2", text: "psst", viewSettings: a.delivery.freshViewSettings({ mode: "view_once", viewCount: 9 }) });
    assert.equal(fake.get("conversations/c1/messages/d2").text, "", "view-once words never sit in the message");
    assert.equal(fake.get("conversations/c1/messages/d2").viewSettings.viewCount, 0, "a fresh, unopened rule");
    assert.equal(fake.get("privateTexts/c1__d2").text, "psst");
    assert.equal(fake.get("conversations/c1").lastMessage, "👁 Message");
    fake.put("users/bo/blocked/ada", { at: "now" });
    await assert.rejects(a.delivery.deliverDM(fake.db, { conversationId: "c1", senderId: "ada", messageId: "d3", text: "hi" }), /can’t message/);
    await assert.rejects(a.delivery.deliverDM(fake.db, { conversationId: "c1", senderId: "eve", messageId: "d4", text: "hi" }), /no longer available/);
    fake.put("conversations/fresh/messages/f0", { senderId: "ada", text: "first", createdAt: "2026-12-01T00:00:00.000Z" });
    await assert.rejects(a.delivery.deliverDM(fake.db, { conversationId: "fresh", senderId: "ada", messageId: "f1", text: "again" }), /Wait for them/, "the opener rule still applies");
  }

  // ── Scheduling ─────────────────────────────────────────────────────────────────────────
  {
    const fake = seed(), a = app(fake, { CRON_SECRET: "s3cret" });
    const soon = new Date(Date.now() + 30_000).toISOString(), later = new Date(Date.now() + 3600_000).toISOString();
    assert.equal((await call(a.scheduled.POST, "ada", { conversationId: "c1", text: "hi", sendAt: soon })).status, 400, "at least a minute ahead");
    assert.equal((await call(a.scheduled.POST, "ada", { conversationId: "c1", text: "hi", sendAt: new Date(Date.now() + 400 * 86400000).toISOString() })).status, 400);
    assert.equal((await call(a.scheduled.POST, "eve", { conversationId: "c1", text: "hi", sendAt: later })).status, 403);
    assert.equal((await call(a.scheduled.POST, "ada", { conversationId: "c1", text: "x".repeat(10001), sendAt: later })).status, 400);
    const made = await json(await call(a.scheduled.POST, "ada", { conversationId: "c1", text: "Happy birthday!", sendAt: later }));
    assert.equal(made.status, 200); assert.equal(made.body.item.text, "Happy birthday!");
    assert.equal(made.body.item.senderId, undefined, "internal fields stay on the server");
    const listed = await json(await call(a.scheduled.GET, "ada", null, "GET", "?conversationId=c1"));
    assert.equal(listed.body.items.length, 1);
    assert.equal((await json(await call(a.scheduled.GET, "bo", null, "GET"))).body.items.length, 0, "the recipient can't see what's coming");

    // Not due yet: nothing moves.
    assert.equal(await a.lib.releaseDue(fake.db), 0);
    // Due: delivered once, pushed, removed from the queue.
    const id = made.body.item.id;
    fake.put("scheduledMessages/" + id, { ...fake.get("scheduledMessages/" + id), sendAt: new Date(Date.now() - 1000).toISOString(), dueAt: new Date(Date.now() - 1000).toISOString() });
    assert.equal((await call(a.cron.POST, null)).status, 401, "the job needs GitHub's signed token or the manual secret");
    const run = await json(await a.cron.POST(new Request("https://x.test/api", { method: "POST", headers: { Authorization: "Bearer s3cret" } })));
    assert.equal(run.body.sent, 1);
    assert.equal(fake.get("conversations/c1/messages/sch-" + id).text, "Happy birthday!");
    assert.ok(fake.get("conversations/c1/messages/sch-" + id).scheduledFor);
    assert.equal(fake.get("scheduledMessages/" + id), undefined);
    assert.equal(a.pushes.length, 1); assert.equal(a.pushes[0].targetUid, "bo"); assert.equal(a.pushes[0].message, "Happy birthday!");
    assert.equal(a.pushes[0].dispatchId, "dm:bo:c1:sch-" + id);

    // Opening the app releases what's due to or from you.
    const second = await json(await call(a.scheduled.POST, "ada", { conversationId: "c1", text: "see you", sendAt: later, viewSettings: { mode: "view_once" } }));
    fake.put("scheduledMessages/" + second.body.item.id, { ...fake.get("scheduledMessages/" + second.body.item.id), sendAt: new Date(Date.now() - 1000).toISOString(), dueAt: new Date(Date.now() - 1000).toISOString() });
    assert.equal((await json(await call(a.release.POST, "bo", {}))).body.sent, 1);
    assert.equal(fake.get(`conversations/c1/messages/sch-${second.body.item.id}`).privateText, true, "scheduled view-once text stays private");
    assert.equal(a.pushes.at(-1).message, "Private message");

    // Send now, cancel, and a refusal that the sender can see.
    const third = await json(await call(a.scheduled.POST, "ada", { conversationId: "c1", text: "now please", sendAt: later }));
    assert.equal((await call(a.release.POST, "bo", { id: third.body.item.id })).status, 404, "only the sender can send it now");
    assert.equal((await json(await call(a.release.POST, "ada", { id: third.body.item.id }))).body.sent, 1);
    const fourth = await json(await call(a.scheduled.POST, "ada", { conversationId: "c1", text: "never mind", sendAt: later }));
    assert.equal((await call(a.scheduled.DELETE, "bo", null, "DELETE", "?id=" + fourth.body.item.id)).status, 404);
    assert.equal((await call(a.scheduled.DELETE, "ada", null, "DELETE", "?id=" + fourth.body.item.id)).status, 200);
    assert.equal(fake.get("scheduledMessages/" + fourth.body.item.id), undefined);
    const fifth = await json(await call(a.scheduled.POST, "ada", { conversationId: "c1", text: "blocked later", sendAt: later }));
    fake.put("users/bo/blocked/ada", { at: "now" });
    fake.put("scheduledMessages/" + fifth.body.item.id, { ...fake.get("scheduledMessages/" + fifth.body.item.id), sendAt: new Date(Date.now() - 1000).toISOString(), dueAt: new Date(Date.now() - 1000).toISOString() });
    assert.equal(await a.lib.releaseDue(fake.db), 0);
    assert.equal(fake.get("scheduledMessages/" + fifth.body.item.id).status, "failed");
    const failed = (await json(await call(a.scheduled.GET, "ada", null, "GET"))).body.items.find((i) => i.id === fifth.body.item.id);
    assert.match(failed.failure, /can’t message/);
    // A failed row leaves the due queue, so it can never crowd out pending ones.
    assert.equal(fake.get("scheduledMessages/" + fifth.body.item.id).dueAt, undefined);
    fake.store.delete("users/bo/blocked/ada");
    assert.equal((await json(await call(a.release.POST, "ada", { id: fifth.body.item.id }))).body.sent, 1);
    assert.equal(fake.get("scheduledMessages/" + fifth.body.item.id), undefined);
  }

  // ── GitHub OIDC: only this repo's main-branch workflow ─────────────────────────────────
  {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
    const fetcher = async () => Response.json({ keys: [jwk] });
    const oidc = loadTs("lib/server/githubOidc.ts", {}, { Buffer, Response });
    const now = Math.floor(Date.now() / 1000);
    const good = { iss: "https://token.actions.githubusercontent.com", aud: "https://www.ileotaku.com", exp: now + 300, iat: now, repository: "IleOtaku/Ileotaku", ref: "refs/heads/main", workflow_ref: "IleOtaku/Ileotaku/.github/workflows/scheduled-messages.yml@refs/heads/main" };
    const sign = (claims, key = privateKey, kid = "k1") => {
      const h = Buffer.from(JSON.stringify({ alg: "RS256", kid })).toString("base64url"), p = Buffer.from(JSON.stringify(claims)).toString("base64url");
      return h + "." + p + "." + crypto.sign("RSA-SHA256", Buffer.from(h + "." + p), key).toString("base64url");
    };
    const check = (token) => oidc.verifyGithubWorkflow(token, { repository: "IleOtaku/Ileotaku", workflow: "scheduled-messages.yml", audience: "https://www.ileotaku.com", fetcher });
    assert.equal(await check(sign(good)), true);
    assert.equal(await check(sign({ ...good, repository: "someone/fork" })), false, "forks can't trigger deliveries");
    assert.equal(await check(sign({ ...good, ref: "refs/heads/feature" })), false);
    assert.equal(await check(sign({ ...good, workflow_ref: "IleOtaku/Ileotaku/.github/workflows/other.yml@refs/heads/main" })), false);
    assert.equal(await check(sign({ ...good, aud: "https://evil.example" })), false);
    assert.equal(await check(sign({ ...good, exp: now - 10 })), false);
    assert.equal(await check(sign(good, crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey)), false, "a forged signature fails");
    assert.equal(await check("not.a.jwt"), false);
    assert.equal(oidc.bearerMatches("Bearer abc", "abc"), true);
    assert.equal(oidc.bearerMatches("Bearer abd", "abc"), false);
    assert.equal(oidc.bearerMatches("Bearer ", undefined), false);
  }
  {
    // Everyday traffic delivers due messages too, so the five-minute job can be paused.
    const queued = [], released = [];
    const sweep = loadTs("lib/server/dueSweep.ts", {
      "next/server": { after: (fn) => queued.push(fn) },
      "@/lib/server/scheduledMessages": { releaseDue: async (db, now, batch) => { released.push(batch); return 1; } },
    }, { console });
    const t0 = Date.parse("2026-12-21T10:00:00.000Z");
    assert.equal(sweep.sweepScheduledSoon({}, t0), true);
    assert.equal(sweep.sweepScheduledSoon({}, t0 + 30_000), false, "at most once a minute per instance");
    assert.equal(sweep.sweepScheduledSoon({}, t0 + 61_000), true);
    assert.equal(released.length, 0, "nothing runs before the response is sent");
    await Promise.all(queued.map((fn) => fn()));
    assert.deepEqual(released, [25, 25]);
    const outside = loadTs("lib/server/dueSweep.ts", {
      "next/server": { after: () => { throw new Error("outside a request"); } },
      "@/lib/server/scheduledMessages": { releaseDue: async () => 0 },
    }, { console });
    assert.equal(outside.sweepScheduledSoon({}, t0), false, "never breaks the request it rides on");
    for (const route of ["app/api/feed/for-you/route.ts", "app/api/dms/scheduled/release/route.ts", "app/api/metrics/ping/route.ts"])
      assert.match(require("node:fs").readFileSync(route, "utf8"), /sweepScheduledSoon\(/, route);
  }
  {
    // The website shows "Open this in the app" instead of a view-once message.
    const ui = require("node:fs").readFileSync("components/messages/ViewControlledMedia.tsx", "utf8");
    assert.match(ui, /if \(!revealed && isViewOnce && !isOwn\) return <OpenInAppCard/);
    assert.match(ui, /Open this in the app/);
    assert.match(ui, /scheme=ileotaku;package=com\.ileotaku\.mobile/);
  }
  console.log("View-once text, scheduled DMs and signed delivery tests passed.");
})().catch((error) => { console.error(error); process.exit(1); });

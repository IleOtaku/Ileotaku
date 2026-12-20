"use strict";
/** Notification Reply / Mark as read: signed pass, one conversation, idempotent, every send check. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const idFor = (uid, key) => "nr-" + crypto.createHash("sha256").update(uid + ":" + key).digest("hex").slice(0, 40);
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const seed = () => createFakeFirestore({
  "users/ada": { displayName: "Ada" }, "users/bo": { displayName: "Bo" }, "users/eve": { displayName: "Eve" },
  "conversations/c1": { participants: ["ada", "bo"], participantNames: { ada: "Ada", bo: "Bo" }, unreadCounts: { ada: 3 } },
  "conversations/c1/messages/m0": { senderId: "bo", text: "hey", createdAt: "2026-12-01T00:00:00.000Z" },
  "conversations/c2": { participants: ["bo", "eve"], unreadCounts: {} },
});
function app(fake) {
  const pushes = [];
  const firebaseAdmin = {
    HttpError, adminDb: () => fake.db,
    async handle(fn) { try { return await fn(); } catch (e) { if (e instanceof HttpError) return Response.json({ message: e.message }, { status: e.status }); throw e; } },
  };
  const env = { REPLY_TOKEN_TEST: "1" };
  const mocks = {
    "firebase-admin/firestore": { FieldValue }, "@/lib/server/firebaseAdmin": firebaseAdmin, "./firebaseAdmin": firebaseAdmin,
    "./nativePush": { sendNativePush: async (input) => { pushes.push(input); return Response.json({ success: true }); } },
  };
  const globals = { Response, Request, process: { env } };
  const tokens = loadTs("lib/server/replyTokens.ts", mocks, globals);
  return { pushes, tokens, route: loadTs("app/api/dms/quick-reply/route.ts", { ...mocks, "@/lib/server/replyTokens": tokens }, globals) };
}
const post = (route, body) => route.POST(new Request("https://x.test/api/dms/quick-reply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const KEY = "a".repeat(40);

(async () => {
  const fake = seed(), a = app(fake);
  const token = a.tokens.signReplyToken("ada", "c1");

  // The pass is tamper-proof and expires.
  assert.equal(a.tokens.verifyReplyToken(token).u, "ada");
  const [body, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ u: "bo", c: "c1", e: Date.now() + 1e9 })).toString("base64url") + "." + sig;
  assert.equal(a.tokens.verifyReplyToken(forged), null, "Changing whose pass it is breaks the signature.");
  assert.equal(a.tokens.verifyReplyToken(token, Date.now() + 4 * 24 * 3600_000), null, "Passes expire.");
  assert.equal(a.tokens.verifyReplyToken(body + "." + sig + ".x"), null);
  assert.equal((await post(a.route, { token: forged, key: KEY, text: "hi" })).status, 401);

  // Reply sends once, as the pass holder, and clears their unread count.
  const r1 = await post(a.route, { token, key: KEY, text: "  on my way  " });
  assert.equal(r1.status, 200);
  assert.equal((await r1.json()).sent, true);
  const sent = fake.get("conversations/c1/messages/" + idFor("ada", KEY));
  assert.equal(sent.senderId, "ada");
  assert.equal(sent.text, "on my way");
  assert.equal(fake.get("conversations/c1").unreadCounts.ada, 0);
  assert.equal(fake.get("conversations/c1").unreadCounts.bo, 1);
  assert.equal(a.pushes.length, 1, "Bo is notified of the reply.");
  assert.equal(a.pushes[0].targetUid, "bo");
  const again = await (await post(a.route, { token, key: KEY, text: "on my way" })).json();
  assert.equal(again.sent, false, "A retried request doesn't send twice.");

  // Mark as read only touches the reader's own count.
  fake.put("conversations/c1", { ...fake.get("conversations/c1"), unreadCounts: { ada: 2, bo: 1 } });
  assert.equal((await post(a.route, { token, key: "b".repeat(40) })).status, 200);
  assert.equal(fake.get("conversations/c1").unreadCounts.ada, 0);
  assert.equal(fake.get("conversations/c1").unreadCounts.bo, 1);

  // A pass for a conversation you've left, or a blocked person, sends nothing.
  const outsider = a.tokens.signReplyToken("ada", "c2");
  assert.equal((await post(a.route, { token: outsider, key: KEY, text: "let me in" })).status, 403);
  assert.equal((await post(a.route, { token: outsider, key: KEY })).status, 403);
  fake.put("users/bo/blocked/ada", { at: "x" });
  assert.equal((await post(a.route, { token, key: "c".repeat(40), text: "still there?" })).status, 403);
  assert.equal((await post(a.route, { token, key: "not-hex", text: "x" })).status, 400);

  // DM pushes carry the pass; the app uses it, and private messages hide from capture on the web.
  const push = fs.readFileSync("lib/server/nativePush.ts", "utf8");
  assert.match(push, /signReplyToken\(input\.targetUid, input\.conversationId!\)/);
  const viewer = fs.readFileSync("components/messages/ViewControlledMedia.tsx", "utf8");
  assert.match(viewer, /useCaptureGuard\(revealed && !!settings\)/, "Every private mode, not only view once.");
  const { isCaptureShortcut } = loadTs("lib/captureGuard.ts", { react: { useEffect() {}, useState: (v) => [v, () => {}] } });
  const k = (o) => ({ key: "", code: "", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });
  assert.equal(isCaptureShortcut(k({ key: "PrintScreen", code: "PrintScreen" })), true);
  assert.equal(isCaptureShortcut(k({ code: "Digit4", metaKey: true, shiftKey: true })), true);
  assert.equal(isCaptureShortcut(k({ code: "KeyP", ctrlKey: true })), true);
  assert.equal(isCaptureShortcut(k({ code: "KeyA", ctrlKey: true })), false);
  assert.match(fs.readFileSync("app/globals.css", "utf8"), /@media print[\s\S]*data-ileotaku-private-media/);

  console.log("Quick reply and capture guard tests passed.");
})().catch((error) => { console.error(error); process.exit(1); });

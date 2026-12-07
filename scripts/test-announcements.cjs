"use strict";
// Announcements: the audience rule, safe links, and the REAL server route against an in-memory
// Firestore — super-admin only, in-app notifications (idempotent ids), device push respecting the
// preference, live banner/modal records with an expiry, ending one early, and every refusal.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const ann = loadTs("lib/announcements.ts");
const DAY = 86_400_000;
const now = Date.now();
const future = new Date(now + 5 * DAY).toISOString();
const past = new Date(now - DAY).toISOString();

assert.equal(ann.inAudience(null, "everyone"), true);
assert.equal(ann.inAudience(null, "platinum"), false);
assert.equal(ann.inAudience({ isPlatinum: true, platinumUntil: future }, "platinum"), true);
assert.equal(ann.inAudience({ isPlatinum: true, platinumUntil: past }, "platinum"), false, "lapsed Platinum isn't Platinum");
assert.equal(ann.inAudience({ isPlatinum: true, isFounder: true }, "platinum"), true);
assert.equal(ann.inAudience({ obaUntil: future }, "oba"), true);
assert.equal(ann.inAudience({ obaUntil: past }, "oba"), false);
assert.equal(ann.inAudience({ isCreator: true, isBanned: true }, "creators"), false);
assert.equal(ann.inAudience({ isBanned: true }, "everyone"), false);
assert.equal(ann.safeAnnouncementLink("/pricing#oba"), "/pricing#oba");
assert.equal(ann.safeAnnouncementLink("https://evil.example"), null);
assert.equal(ann.safeAnnouncementLink("//evil.example"), null);
assert.equal(ann.safeAnnouncementLink("javascript:alert(1)"), null);

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const pushed = [];
const native = [];

function harness(initial) {
  const fake = createFakeFirestore(initial);
  const firebaseAdmin = {
    HttpError,
    adminDb: () => fake.db,
    authenticate: async (req, role) => {
      const uid = (req.headers.get("authorization") ?? "").replace("Bearer ", "");
      if (!uid) throw new HttpError(401, "Please sign in again.");
      if (role === "super" && uid !== "boss") throw new HttpError(403, "Super Admin only.");
      return { uid, profile: { displayName: "Boss" }, isSuperAdmin: uid === "boss", isAccountant: false };
    },
    handle: async (fn) => {
      try { return await fn(); } catch (e) { return Response.json({ success: false, message: e.message }, { status: e.status ?? 500 }); }
    },
  };
  const mocks = {
    "firebase-admin/firestore": { FieldValue },
    "firebase-admin/messaging": { getMessaging: () => ({ sendEach: async (msgs) => {
      pushed.push(...msgs);
      return { successCount: msgs.filter((m) => m.token !== "dead-token").length, responses: msgs.map((m) => (m.token === "dead-token" ? { error: { code: "messaging/registration-token-not-registered" } } : {})) };
    } }) },
    "@/lib/server/firebaseAdmin": firebaseAdmin,
    "@/lib/server/nativePush": { sendNativePush: async (input) => { native.push(input); return Response.json({ accepted: input.targetUid === "plat" ? 1 : 0 }); } },
    "@/types": { NotificationType: { ANNOUNCEMENT: "ANNOUNCEMENT" } },
  };
  const route = loadTs("app/api/admin/announcements/route.ts", mocks, { process: { env: {} }, Response, Request });
  return { fake, post: (uid, body) => route.POST(new Request("https://t.local/api/admin/announcements", {
    method: "POST", headers: { "Content-Type": "application/json", ...(uid ? { Authorization: `Bearer ${uid}` } : {}) }, body: JSON.stringify(body),
  })) };
}

(async () => {
  const h = harness({
    "users/boss": { isAdmin: true },
    "users/plat": { isPlatinum: true, platinumUntil: future, fcmTokens: ["web-token-123456789012345", "dead-token"] },
    "users/lapsed": { isPlatinum: true, platinumUntil: past },
    "users/quiet": { isPlatinum: true, platinumUntil: future, fcmTokens: ["quiet-token-1234567890123"], notificationPreferences: { announcements: false } },
    "users/reader": {},
    "users/banned": { isBanned: true },
  });
  const base = { title: "Oba is here", body: "The tier above Platinum.", target: "platinum", deliverInApp: true, deliverPush: true, deliverHomeBanner: true, deliverCriticalModal: false, link: "/pricing#oba", liveDays: 3 };

  let res = await h.post("plat", base);
  assert.equal(res.status, 403, "super admin only");
  res = await h.post(null, base);
  assert.equal(res.status, 401);
  for (const bad of [{ title: "" }, { body: "" }, { target: "aliens" }, { link: "https://evil.example" }, { deliverInApp: false, deliverPush: false, deliverHomeBanner: false }]) {
    res = await h.post("boss", { ...base, ...bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }

  res = await h.post("boss", base);
  const out = await res.json();
  assert.equal(res.status, 200, JSON.stringify(out));
  assert.equal(out.recipientCount, 2, "active Platinum only (plat + quiet)");
  assert.ok(h.fake.get(`users/plat/notifications/ann_${out.id}`), "in-app notification");
  assert.equal(h.fake.get(`users/plat/notifications/ann_${out.id}`).actionURL, "/pricing#oba");
  assert.ok(h.fake.get(`users/quiet/notifications/ann_${out.id}`), "in-app even with push off");
  assert.equal(h.fake.get(`users/lapsed/notifications/ann_${out.id}`), undefined);
  assert.equal(pushed.length, 2, "web push to plat's two tokens only (quiet opted out)");
  assert.ok(pushed.every((m) => m.notification.title === "Oba is here"), "push carries the title");
  assert.deepEqual(native.map((n) => n.targetUid), ["plat"]);
  assert.equal(out.pushSent, 1);
  assert.deepEqual([...h.fake.get("users/plat").fcmTokens], ["web-token-123456789012345"], "dead token pruned");
  const live = h.fake.get(`liveAnnouncements/${out.id}`);
  assert.equal(live.banner, true);
  assert.equal(live.modal, false);
  assert.ok(Math.abs(Date.parse(live.expiresAt) - (now + 3 * DAY)) < 60_000);
  const record = h.fake.get(`announcements/${out.id}`);
  assert.equal(record.recipientCount, 2);
  assert.equal(record.sentBy, "boss");

  // No banner/modal: no live record.
  res = await h.post("boss", { ...base, target: "everyone", deliverHomeBanner: false, deliverPush: false });
  const out2 = await res.json();
  assert.equal(out2.recipientCount, 5, "everyone except the banned account");
  assert.equal(h.fake.get(`liveAnnouncements/${out2.id}`), undefined);

  // Ending a live one.
  res = await h.post("plat", { action: "end", id: out.id });
  assert.equal(res.status, 403);
  res = await h.post("boss", { action: "end", id: out.id });
  assert.equal(res.status, 200);
  assert.equal(h.fake.get(`liveAnnouncements/${out.id}`), undefined);
  assert.ok(h.fake.get(`announcements/${out.id}`).endedAt);

  const rules = fs.readFileSync("firestore.rules", "utf8");
  assert.match(rules, /match \/liveAnnouncements\/\{announcementId\} \{\s*allow read: if true;\s*allow write: if false;/);
  assert.match(rules, /match \/announcements\/\{announcementId\} \{\s*allow read: if isAdmin\(\);[^}]*allow write: if false;/);
  console.log("announcements: ok");
})().catch((e) => { console.error(e); process.exit(1); });

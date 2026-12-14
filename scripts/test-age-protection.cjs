"use strict";
// Age protection: date-of-birth maths, the locked one-time date of birth, the admin-reviewed ID
// check (private upload, approve/reject, photo deleted), admin corrections, and the explicit gate
// the chapter API and firestore.rules share. Runs the real routes against an in-memory Firestore.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const { createFakeFirestore, FieldValue } = require("./fake-firestore.cjs");

const age = loadTs("lib/agePolicy.ts");
const read = (p) => fs.readFileSync(p, "utf8");
const at = (iso) => new Date(iso);

/* ------------------------------------------------------------------ pure */
assert.equal(JSON.stringify(age.parseBirthDate("2000-02-29")), JSON.stringify({ year: 2000, month: 2, day: 29 }));
assert.equal(age.parseBirthDate("2001-02-29"), null, "not a leap year");
assert.equal(age.parseBirthDate("2000-13-01"), null);
assert.equal(age.parseBirthDate("2000-1-1"), null, "needs zero padding");
assert.equal(age.parseBirthDate(20000101), null);
const b = age.parseBirthDate("2008-12-14");
assert.equal(age.ageOn(b, at("2026-12-13T23:00:00Z")), 17, "day before the birthday");
assert.equal(age.ageOn(b, at("2026-12-14T00:00:00Z")), 18, "on the birthday");
assert.equal(age.adultFromDate(b), "2026-12-14T00:00:00.000Z");
assert.equal(age.adultFromDate(age.parseBirthDate("2008-02-29")), "2026-03-01T00:00:00.000Z", "leap-day babies turn 18 on 1 March");
assert.equal(age.birthDateProblem(age.parseBirthDate("2030-01-01"), at("2026-12-13T00:00:00Z")), "future");
assert.equal(age.birthDateProblem(age.parseBirthDate("1890-01-01"), at("2026-12-13T00:00:00Z")), "too_old");
assert.equal(age.birthDateProblem(age.parseBirthDate("2020-01-01"), at("2026-12-13T00:00:00Z")), null, "under 13 is the caller's call");
assert.equal(age.birthDateProblem(null), "invalid");

const NOW = Date.parse("2026-12-13T12:00:00Z");
assert.equal(age.adultCheckState({}, NOW), "not_confirmed");
assert.equal(age.adultCheckState({ ageConfirmedAt: "x", adultFrom: "2027-01-01T00:00:00Z" }, NOW), "too_young");
assert.equal(age.adultCheckState({ ageConfirmedAt: "x", adultFrom: "2010-01-01T00:00:00Z" }, NOW), "can_apply");
assert.equal(age.adultCheckState({ ageConfirmedAt: "x", adultFrom: "2010-01-01T00:00:00Z", adultVerification: { status: "pending" } }, NOW), "pending");
assert.equal(age.adultCheckState({ ageConfirmedAt: "x", adultFrom: "2010-01-01T00:00:00Z", adultVerifiedAt: "y" }, NOW), "verified");
// The explicit gate: the legacy self-declared flag counts for nothing; ID check AND opt-in.
assert.equal(age.canSeeExplicit({ isAdult: true, birthYear: 1990 }), false);
assert.equal(age.canSeeExplicit({ showExplicit: true }), false);
assert.equal(age.canSeeExplicit({ adultVerifiedAt: "2026-12-01" }), false, "must opt in");
assert.equal(age.canSeeExplicit({ adultVerifiedAt: "2026-12-01", showExplicit: true }), true);
const gate = loadTs("lib/ageGate.ts");
assert.equal(gate.isAdultReader({ isAdult: true }), false, "client filters use the same test");

/* ------------------------------------------------- wiring (source checks) */
const rules = read("firestore.rules");
assert.match(rules, /function ageFieldsUnchanged\(\)/);
assert.match(rules, /&& ageFieldsUnchanged\(\)/, "user updates can't touch age fields");
assert.match(rules, /p\.get\('adultVerifiedAt', null\) == null/, "new profiles can't arrive verified");
assert.match(rules, /match \/ageRecords\/\{uid\} \{\s*allow read: if isAdmin\(\);\s*allow write: if false;/);
assert.doesNotMatch(rules.slice(rules.indexOf("function chapterAudienceAllowed")), /^[^/]*'isAdult'/m, "rules no longer trust isAdult");
assert.match(read("app/api/chapters/content/route.ts"), /canSeeExplicit\(viewer\.data\(\)\)/);
assert.doesNotMatch(read("lib/auth.ts"), /isAdult/, "signup no longer self-declares adulthood");
assert.doesNotMatch(read("components/profile/SettingsTab.tsx"), /isAdult/, "Settings can't change age any more");
assert.match(read("app/layout.tsx"), /<AgeGate>/);

/* --------------------------------------------------------- the real routes */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function harness(initial, { destroyOk = true } = {}) {
  const fake = createFakeFirestore(initial);
  const calls = [];
  const firebaseAdmin = {
    HttpError,
    adminDb: () => fake.db,
    async authenticate(request) {
      const token = (request.headers.get("authorization") || "").replace(/^Bearer /, "");
      if (!token) throw new HttpError(401, "Please sign in again.");
      const snap = await fake.db.collection("users").doc(token).get();
      if (!snap.exists) throw new HttpError(403, "Account not found.");
      return { uid: token, profile: snap.data(), isSuperAdmin: false, isAccountant: false };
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
    "@/types": { NotificationType: { AGE_VERIFICATION: "AGE_VERIFICATION" } },
  };
  const env = { NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "key", CLOUDINARY_API_SECRET: "secret" };
  const fetch = async (url, init) => {
    calls.push({ url, body: init?.body });
    return Response.json({ result: destroyOk ? "ok" : "error" }, { status: destroyOk ? 200 : 500 });
  };
  const globals = { process: { env }, Response, Request, FormData, URLSearchParams, fetch };
  const routes = {
    age: loadTs("app/api/account/age/route.ts", mocks, globals),
    adult: loadTs("app/api/account/adult-verification/route.ts", mocks, globals),
    admin: loadTs("app/api/admin/age/route.ts", mocks, globals),
  };
  const post = async (route, body, auth) => {
    const res = await routes[route].POST(new Request("https://t.local/x", {
      method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
      body: JSON.stringify(body),
    }));
    return { status: res.status, body: await res.json() };
  };
  return { fake, post, calls };
}

(async () => {
  const today = new Date();
  const yearsAgo = (n, dayShift = 0) => {
    const d = new Date(Date.UTC(today.getUTCFullYear() - n, today.getUTCMonth(), today.getUTCDate() + dayShift));
    return d.toISOString().slice(0, 10);
  };
  const h = harness({
    "users/adult": { displayName: "Ada", handle: "ada" },
    "users/teen": { displayName: "Tobi" },
    "users/kid": { displayName: "Kid" },
    "users/admin": { displayName: "Boss", isAdmin: true },
    "users/admin2": { displayName: "Second", isAdmin: true },
    "users/reader": { displayName: "Plain" },
  });

  // Date of birth: signed in only, real dates only, once only.
  let r = await h.post("age", { birthDate: yearsAgo(25) }, null);
  assert.equal(r.status, 401);
  r = await h.post("age", { birthDate: "2001-02-29" }, "adult");
  assert.equal(r.status, 400);
  r = await h.post("age", { birthDate: yearsAgo(-1) }, "adult");
  assert.equal(r.status, 400, "future");
  r = await h.post("age", { birthDate: yearsAgo(25) }, "adult");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ageBlocked, false);
  const adult = h.fake.get("users/adult");
  assert.ok(adult.ageConfirmedAt);
  assert.ok(Date.parse(adult.adultFrom) < Date.now());
  assert.equal(adult.birthYear, undefined, "date of birth never lands on the public profile");
  assert.equal(h.fake.get("ageRecords/adult").birthDate, yearsAgo(25));
  r = await h.post("age", { birthDate: yearsAgo(40) }, "adult");
  assert.equal(r.status, 409, "locked once set");
  assert.equal(h.fake.get("ageRecords/adult").birthDate, yearsAgo(25));

  r = await h.post("age", { birthDate: yearsAgo(16) }, "teen");
  assert.equal(r.status, 200);
  assert.ok(Date.parse(h.fake.get("users/teen").adultFrom) > Date.now());
  r = await h.post("age", { birthDate: yearsAgo(10) }, "kid");
  assert.equal(r.status, 200);
  assert.equal(r.body.ageBlocked, true, "under 13 is recorded and blocks the account");
  assert.equal(h.fake.get("users/kid").ageBlocked, true);

  // ID check: needs a confirmed date of birth that makes you 18+.
  r = await h.post("adult", { action: "upload" }, "reader");
  assert.equal(r.status, 409, "no date of birth yet");
  r = await h.post("adult", { action: "upload" }, "teen");
  assert.equal(r.status, 403, "under 18 can't apply");
  r = await h.post("adult", { action: "upload" }, "adult");
  assert.equal(r.status, 200);
  const grant = r.body;
  assert.equal(grant.type, "authenticated", "private asset, no public URL");
  assert.match(grant.publicId, /^adult-id\/[a-f0-9]{32}\/[a-f0-9]{32}$/);
  assert.ok(grant.signature && !JSON.stringify(grant).includes("secret"), "the API secret never leaves the server");
  // Someone else's upload can't be submitted as yours.
  const other = await h.post("adult", { action: "upload" }, "admin");
  assert.equal(other.status, 409, "admins need a date of birth too");
  r = await h.post("adult", { action: "submit", publicId: grant.publicId.replace(/adult-id\/[a-f0-9]{32}/, "adult-id/" + "0".repeat(32)), format: "jpg" }, "adult");
  assert.equal(r.status, 400);
  r = await h.post("adult", { action: "submit", publicId: grant.publicId, format: "exe" }, "adult");
  assert.equal(r.status, 400);
  r = await h.post("adult", { action: "submit", publicId: grant.publicId, format: "jpg" }, "adult");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(h.fake.get("users/adult").adultVerification.status, "pending");
  assert.equal(h.fake.get("ageRecords/adult").verification.publicId, grant.publicId);
  r = await h.post("adult", { action: "upload" }, "adult");
  assert.equal(r.status, 409, "one request at a time");

  // Admin review.
  r = await h.post("admin", { action: "view", uid: "adult" }, "reader");
  assert.equal(r.status, 403, "admins only");
  r = await h.post("admin", { action: "view", uid: "adult" }, "admin");
  assert.equal(r.status, 200);
  assert.match(r.body.url, /^https:\/\/api\.cloudinary\.com\/v1_1\/demo\/image\/download\?/);
  assert.match(r.body.url, /type=authenticated/);
  assert.match(r.body.url, /expires_at=\d+/);
  assert.ok(h.fake.paths("ageAudit/").length >= 1, "viewing an ID is audited");
  r = await h.post("admin", { action: "reject", uid: "adult" }, "admin");
  assert.equal(r.status, 400, "a rejection needs a reason");
  r = await h.post("admin", { action: "approve", uid: "admin" }, "admin");
  assert.equal(r.status, 403, "not on your own account");
  r = await h.post("admin", { action: "approve", uid: "adult", note: "Passport matches" }, "admin");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.photoDeleted, true);
  assert.ok(h.calls.some((c) => c.url.endsWith("/image/destroy")), "photo destroyed");
  const destroyForm = h.calls.find((c) => c.url.endsWith("/image/destroy")).body;
  assert.equal(destroyForm.get("public_id"), grant.publicId);
  assert.equal(destroyForm.get("type"), "authenticated");
  const verified = h.fake.get("users/adult");
  assert.ok(verified.adultVerifiedAt);
  assert.equal(verified.adultVerification, undefined);
  assert.equal(age.canSeeExplicit(verified), false, "still needs their own opt-in");
  assert.equal(age.canSeeExplicit({ ...verified, showExplicit: true }), true);
  assert.equal(h.fake.get("ageRecords/adult").verification.publicId, null);
  assert.equal(h.fake.get("ageRecords/adult").verification.photoDeleted, true);
  assert.ok(h.fake.paths("users/adult/notifications/").length === 1, "they're told");
  r = await h.post("admin", { action: "approve", uid: "adult", note: "again" }, "admin2");
  assert.equal(r.status, 409, "decided once");

  // Correcting a date of birth: reason required, audited, can remove adult access or block.
  r = await h.post("admin", { action: "setBirthDate", uid: "adult", birthDate: yearsAgo(17) }, "admin");
  assert.equal(r.status, 400, "reason required");
  h.fake.put("users/adult", { ...h.fake.get("users/adult"), showExplicit: true });
  r = await h.post("admin", { action: "setBirthDate", uid: "adult", birthDate: yearsAgo(17), note: "Support ticket: real ID shows 17" }, "admin");
  assert.equal(r.status, 200);
  const corrected = h.fake.get("users/adult");
  assert.equal(corrected.adultVerifiedAt, undefined, "under 18 loses adult access");
  assert.equal(corrected.showExplicit, false);
  assert.equal(age.canSeeExplicit(corrected), false);
  const record = h.fake.get("ageRecords/adult");
  assert.equal(record.birthDate, yearsAgo(17));
  assert.equal(record.history.length, 2, "history kept");
  const audits = h.fake.paths("ageAudit/").map((p) => h.fake.get(p));
  assert.ok(audits.some((a) => a.action === "setBirthDate" && a.from === yearsAgo(25) && a.to === yearsAgo(17)));
  r = await h.post("admin", { action: "setBirthDate", uid: "kid", birthDate: yearsAgo(14), note: "Typo at signup, birth certificate seen" }, "admin");
  assert.equal(r.status, 200);
  assert.equal(h.fake.get("users/kid").ageBlocked, false, "an admin can unblock after a correction");

  // A rejection: reason shown to them, retry only after 24 hours, photo deleted.
  const h2 = harness({
    "users/a": { displayName: "A", ageConfirmedAt: "2026-01-01T00:00:00Z", adultFrom: "2010-01-01T00:00:00.000Z" },
    "ageRecords/a": { birthDate: "1992-01-01" },
    "users/admin": { isAdmin: true },
  }, { destroyOk: false });
  const g = (await h2.post("adult", { action: "upload" }, "a")).body;
  assert.equal((await h2.post("adult", { action: "submit", publicId: g.publicId, format: "png" }, "a")).status, 200);
  r = await h2.post("admin", { action: "reject", uid: "a", note: "The photo was too blurry to read." }, "admin");
  assert.equal(r.status, 200);
  assert.equal(r.body.photoDeleted, false, "a failed delete is reported, not hidden");
  assert.equal(h2.fake.get("ageRecords/a").verification.publicId, g.publicId, "kept so it can be retried");
  assert.equal(h2.fake.get("users/a").adultVerification.status, "rejected");
  assert.equal(h2.fake.get("users/a").adultVerification.reason, "The photo was too blurry to read.");
  assert.equal(h2.fake.get("users/a").adultVerifiedAt, undefined);
  r = await h2.post("adult", { action: "upload" }, "a");
  assert.equal(r.status, 429, "wait 24 hours before trying again");

  // Upload quota.
  const h3 = harness({ "users/q": { ageConfirmedAt: "x", adultFrom: "2000-01-01T00:00:00.000Z" } });
  for (let i = 0; i < 5; i++) assert.equal((await h3.post("adult", { action: "upload" }, "q")).status, 200);
  assert.equal((await h3.post("adult", { action: "upload" }, "q")).status, 429);

  console.log("Age protection tests passed.");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

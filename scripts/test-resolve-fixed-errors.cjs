"use strict";
const assert = require("node:assert/strict");
const { createFakeFirestore } = require("./fake-firestore.cjs");
const lib = require("./resolve-fixed-errors.cjs");

(async () => {
  const msg = "Function setDoc() called with invalid data. Unsupported field value: undefined (found in field previewUrl in document users/abc/nowPlaying/default)";
  assert.equal(lib.fixFor(msg)?.id, "nowplaying-undefined-field");
  assert.equal(lib.fixFor("Unsupported field value: undefined (found in field x in document posts/p1)"), null);
  assert.equal(lib.fixFor(undefined), null);

  const fake = createFakeFirestore();
  fake.put("errors/a", { status: "open", message: msg });
  fake.put("errors/b", { status: "open", message: msg.replace("previewUrl", "albumArt") });
  fake.put("errors/c", { status: "open", message: "Something else broke" });
  fake.put("errors/d", { status: "resolved", message: msg });

  const dry = await lib.resolveFixed(fake.db, { apply: false });
  assert.equal(dry.total, 2);
  assert.equal(fake.get("errors/a").status, "open", "A dry run writes nothing.");

  const applied = await lib.resolveFixed(fake.db, { apply: true, now: "2026-12-17T00:00:00.000Z" });
  assert.equal(applied.total, 2);
  assert.equal(fake.get("errors/a").status, "resolved");
  assert.equal(fake.get("errors/b").status, "resolved");
  assert.equal(fake.get("errors/c").status, "open", "Unrelated errors stay open.");
  assert.match(fake.get("errors/a").resolvedNote, /PR #122/);

  const masked = lib.redact("Missing doc users/Xy7Kq2LmNp9RsT4uVw1zAb3cDe5f for a.b@c.com at https://x.io/p?id=9 after 42 tries");
  assert.equal(masked, "Missing doc users/<id> for <email> at <url> after # tries");
  assert.equal(lib.redact("Missing or insufficient permissions."), "Missing or insufficient permissions.");
  assert.equal(lib.redact("verification.getActivePaidVerifications"), "verification.getActivePaidVerifications");
  assert.equal(lib.redact("doc kQPWzXyRtUvLmNoPaBcDeF gone"), "doc <id> gone");
  assert.equal(lib.signature({ message: "boom 7", context: { operation: "sendDM" } }), "[sendDM] boom #");
  assert.equal(lib.signature({ message: "x".repeat(200) }).length, 4 + 140 + 1);
  assert.equal(dry.remaining[0][1], 1);
  assert.equal(dry.remaining[0][0], "[-] Something else broke");

  assert.equal(lib.parseArgs(["--apply"]).confirmed, false);
  await assert.rejects(lib.run(["--project-id", "other"]), /ileotaku-17a2d/);
  await assert.rejects(lib.run(["--project-id", "ileotaku-17a2d", "--apply"]), /confirm-resolve-fixed/);
  console.log("Resolve-fixed-errors tests passed.");
})().catch((error) => { console.error(error); process.exit(1); });

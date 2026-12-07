"use strict";
// Hidden features: chat word effects match whole words only (no false fires), milestone maths,
// and every secret achievement is wired to a trigger somewhere in the app.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");

const fx = loadTs("lib/chatEffects.ts");
assert.equal(fx.chatEffectFor("Congrats on the new chapter!!").id, "confetti");
assert.equal(fx.chatEffectFor("happy birthday ada 🎂").id, "birthday");
assert.equal(fx.chatEffectFor("JOLLOF tonight?").id, "jollof");
assert.equal(fx.chatEffectFor("dattebayo").id, "dattebayo");
assert.equal(fx.chatEffectFor("i love youuu"), null, "whole words only");
assert.equal(fx.chatEffectFor("the congratsulatory"), null);
assert.equal(fx.chatEffectFor("see you later"), null);
assert.equal(fx.chatEffectFor("x".repeat(300) + " congrats"), null, "long pastes don't fire");
assert.equal(fx.chatEffectFor(undefined), null);
for (const e of fx.CHAT_EFFECTS) assert.ok(e.emojis.length >= 2 && e.words.length >= 1, e.id);

const read = (p) => fs.readFileSync(p, "utf8");
const secretsSrc = read("lib/secrets.ts");
const m = secretsSrc.match(/EARNING_MILESTONES[^=]*= \[([\s\S]*?)\];/);
const kobo = [...m[1].matchAll(/kobo: ([\d_]+)/g)].map((x) => Number(x[1].replace(/_/g, "")));
assert.deepEqual(kobo, [1, 100_000, 1_000_000, 10_000_000, 100_000_000], "first naira → ₦1M");

const ach = read("lib/achievements.ts");
const secretIds = [...ach.matchAll(/\{ id: "([a-z-]+)",[^\n]*secret: true \}/g)].map((x) => x[1]);
assert.ok(secretIds.length >= 8, "secret achievements exist");
const everything = ["components", "lib", "app"].flatMap(function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : /\.tsx?$/.test(d.name) ? [read(`${dir}/${d.name}`)] : []));
}).join("\n");
for (const id of secretIds) {
  const wired = everything.includes(`unlockSecret("${id}")`) || ach.includes(`case "${id}":`);
  assert.ok(wired, `secret ${id} has a trigger`);
}
assert.match(read("app/layout.tsx"), /<SecretListener \/>/);
assert.match(read("app/layout.tsx"), /<SecretFxLayer \/>/);
console.log("hidden features: ok");

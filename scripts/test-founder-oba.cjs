"use strict";
// The founder's permanent Oba grant: only the one founder account with the zamyilton handle, the
// permanent date matches lib/oba.ts, chosen effects are kept, and the workflow requires confirmation.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const g = require("./grant-founder-oba.cjs");
const oba = loadTs("lib/oba.ts");

assert.equal(g.OBA_PERMANENT_UNTIL, oba.OBA_PERMANENT_UNTIL);
assert.ok(oba.obaActiveNow({ obaUntil: oba.OBA_PERMANENT_UNTIL }, Date.parse("2999-01-01")), "never runs out");
assert.ok(oba.flairActive({ until: oba.OBA_PERMANENT_UNTIL }));

assert.match(g.pickFounder([]).error, /found 0/);
assert.match(g.pickFounder([{ id: "a", data: { handleLower: "zamyilton" } }, { id: "b", data: {} }]).error, /found 2/);
assert.match(g.pickFounder([{ id: "a", data: { handleLower: "someoneelse" } }]).error, /not zamyilton/);
assert.equal(g.pickFounder([{ id: "z", data: { handleLower: "zamyilton" } }]).uid, "z");
assert.equal(g.pickFounder([{ id: "z", data: { handle: "Zamyilton" } }]).uid, "z");

const fresh = g.planGrant("z", { displayName: "Isaac" }, undefined, "2026-12-07T00:00:00.000Z");
assert.equal(fresh.patch.obaUntil, g.OBA_PERMANENT_UNTIL);
assert.equal(fresh.patch.platinumUntil, g.OBA_PERMANENT_UNTIL, "Oba includes Platinum");
assert.equal(fresh.patch.isPlatinum, true);
assert.equal(fresh.flairDoc.until, g.OBA_PERMANENT_UNTIL);
assert.equal(fresh.flairDoc.name, oba.DEFAULT_FLAIR.name);
assert.equal(fresh.flairDoc.accent, oba.DEFAULT_FLAIR.accent);
assert.equal(fresh.flairDoc.displayName, "Isaac");
assert.equal(fresh.already, false);
const kept = g.planGrant("z", { obaUntil: g.OBA_PERMANENT_UNTIL, platinumUntil: g.OBA_PERMANENT_UNTIL }, { until: g.OBA_PERMANENT_UNTIL, name: "kente", aura: "stars" }, "x");
assert.equal(kept.flairDoc.name, "kente", "keeps chosen effects");
assert.equal(kept.flairDoc.aura, "stars");
assert.equal(kept.already, true);

const wf = fs.readFileSync(".github/workflows/firebase-release.yml", "utf8");
assert.match(wf, /grant-founder-oba\)\s*\n\s*node scripts\/grant-founder-oba\.cjs .*--apply/);
assert.match(wf, /"\$OPERATION" == "grant-founder-oba"/, "the apply needs CONFIRM-ILEOTAKU-PRODUCTION");
console.log("founder oba: ok");

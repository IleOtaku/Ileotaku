"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const script = fs.readFileSync("scripts/import-official-free-anime.js", "utf8");
const output = execFileSync(process.execPath, ["scripts/import-official-free-anime.js"], {
  encoding: "utf8", timeout: 15000,
});
assert.match(output, /OFFICIAL FREE ANIME GOD MARS/);
assert.match(output, /OFFICIAL FREE ANIME We Rent Tsukumogami/);
assert.match(output, /OFFICIAL FREE ANIME The Gutsy Frog/);
assert.match(output, /DRY RUN ONLY - no Firestore writes/);
assert.match(output, /non-commercial soundtrack/);
assert.match(script, /source: "official_external"/);
assert.match(script, /rightsBasis: "official-link"/);
assert.match(script, /monetizationEnabled: false/);
assert.match(script, /videoUrl: ""/);
assert.match(script, /officialUrl: entry\.url/);
assert.match(script, /if \(APPLY && !CONFIRM\)/);
assert.match(script, /Refusing wrong Firebase project/);
assert.doesNotMatch(script, /youtube\.com\/(?:watch|embed)\//);
const types = fs.readFileSync("lib/animationCatalog.ts", "utf8");
assert.match(types, /"official_external"/);
assert.doesNotMatch(types.match(/export const VALID_RIGHTS[^;]+;/)?.[0] || "", /official-link/);
const client = fs.readFileSync("components/animation/AnimationDetailClient.tsx", "utf8");
assert.match(client, /series\.source === "official_external"/);
assert.match(client, /Official YouTube playlist|official YouTube playlist/);
console.log("Official anime importer is non-monetized, dry-run-safe and limited to verified rightsholder playlist links.");

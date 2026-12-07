"use strict";
// Platinum perks, offline: early access timing and who can read early, the server and rules
// gates, and offline reading (downloads readable in the app and on /offline.html via the SW).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const ea = loadTs("lib/earlyAccess.ts");
const read = (p) => fs.readFileSync(p, "utf8");

const now = Date.parse("2026-12-07T12:00:00Z");
const DAY = 86_400_000;
assert.equal(ea.EARLY_ACCESS_DAYS, 3);
assert.equal(ea.earlyAccessUntilMs(new Date(now).toISOString()), now);
assert.equal(ea.earlyAccessUntilMs({ seconds: now / 1000 }), now);
assert.equal(ea.earlyAccessUntilMs({ _seconds: now / 1000 }), now);
assert.equal(ea.earlyAccessUntilMs({ toMillis: () => now }), now);
assert.equal(ea.earlyAccessUntilMs(null), 0);
assert.equal(ea.inEarlyAccess({ earlyAccessUntil: now + DAY }, now), true);
assert.equal(ea.inEarlyAccess({ earlyAccessUntil: now - 1 }, now), false);
assert.equal(ea.inEarlyAccess({}, now), false);
const until = new Date(now + DAY).toISOString();
assert.equal(ea.platinumActiveNow({ isPlatinum: true, platinumUntil: until }, now), true);
assert.equal(ea.platinumActiveNow({ isPlatinum: true, platinumUntil: new Date(now - 1).toISOString() }, now), false, "lapsed");
assert.equal(ea.platinumActiveNow({ isPlatinum: true }, now), false, "no paid-through date");
assert.equal(ea.platinumActiveNow({ isAdmin: true }, now), true);
assert.equal(ea.platinumActiveNow(null, now), false);

// Server gates: content and unlock refuse early chapters to non-members (author excepted).
const content = read("app/api/chapters/content/route.ts");
assert.match(content, /inEarlyAccess\(chapter\) && uid !== authorId\)[\s\S]{0,300}if \(!platinumActiveNow\(viewer\)\)/);
assert.match(content, /earlyAccess: true/);
const unlock = read("app/api/chapters/unlock/route.ts");
assert.match(unlock, /inEarlyAccess/);
assert.match(unlock, /platinumActiveNow/);
// Rules: direct reads wait for the window; creators can't set a window longer than 8 days.
const rules = read("firestore.rules");
assert.match(rules, /function earlyAccessOpen\(/);
assert.match(rules, /function validEarlyAccess\(/);
assert.match(rules, /duration\.value\(8, 'd'\)/);
// Publishing writes the window as a Timestamp so rules can compare it with request.time.
assert.match(read("lib/publishedSeries.ts"), /earlyAccessUntil: Timestamp\.fromMillis\(Date\.now\(\) \+ EARLY_ACCESS_MS\)/);

// Offline: readers use downloads first; the SW serves /offline.html, which reads the same DB.
const offline = read("lib/offlineReader.ts");
const page = read("public/offline.html");
const sw = read("public/sw.js");
const dbName = /DB_NAME = "([^"]+)"/.exec(offline)[1];
assert.match(page, new RegExp(`DB_NAME = "${dbName}"`));
assert.match(page, /"ileotaku-chapter-" \+ c\.chapterId \+ "::text"/, "prose key matches");
assert.match(offline, /::text/);
assert.match(sw, /request\.mode !== "navigate"/);
assert.match(sw, /OFFLINE_URL = "\/offline\.html"/);
const offlineCache = /OFFLINE_CACHE = "([^"]+)"/.exec(sw)[1];
assert.equal(/^ileotaku-(shell|static|dynamic|covers|chapters)-/.test(offlineCache), false, "activate mustn't delete the offline cache");
assert.match(read("components/reader/ReaderClient.tsx"), /getDownloadedChapter\(/);
assert.match(read("components/reader/ProseReaderClient.tsx"), /getDownloadedProse\(/);

console.log("Platinum perk tests passed.");

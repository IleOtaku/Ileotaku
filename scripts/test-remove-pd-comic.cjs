#!/usr/bin/env node
"use strict";
/** Removing an imported public-domain comic deletes it and every reference, and never touches creator works. */
const assert = require("node:assert/strict");
const { createFakeFirestore } = require("./fake-firestore.cjs");
const { execFileSync } = require("node:child_process");

// The release workflow runs the remover with --apply; loading the importer must not trip the
// importer's own --apply guard. (Stops at the missing service account, before any write.)
try {
  execFileSync(process.execPath, ["scripts/remove-pd-comic.cjs", "--work=pd-hokusai-manga", "--apply", "--confirm-pd-comic-remove"],
    { env: { PATH: process.env.PATH }, stdio: "pipe" });
} catch (error) {
  const out = String(error.stderr) + String(error.stdout);
  assert.match(out, /FIREBASE_SERVICE_ACCOUNT is missing/, "remover should reach the credential check: " + out);
  assert.doesNotMatch(out, /confirm-pd-comics-import/);
}
const { CATALOG, REMOVED_WORKS } = require("./import-public-domain-comics.cjs");
const { removeWork, isImportedPublicDomain, assertRemovable } = require("./remove-pd-comic.cjs");

const ID = "pd-hokusai-manga";

(async () => {
  assert.ok(REMOVED_WORKS.includes(ID), "Hokusai is on the removed list");
  assert.ok(!CATALOG.some((w) => w.id === ID), "Hokusai can't be re-imported");
  assert.throws(() => assertRemovable("pd-little-nemo"), /not on the removable list/);
  assert.ok(!isImportedPublicDomain({ source: "public_domain", isPublicDomain: true, authorId: "creator" }));

  const seed = () => {
    const fake = createFakeFirestore();
    fake.put(`publishedSeries/${ID}`, { title: "Hokusai Manga", source: "public_domain", isPublicDomain: true, authorId: "" });
    fake.put(`series/${ID}/chapters/part-001`, { images: ["a"] });
    fake.put(`series/${ID}/ratings/reader`, { stars: 5 });
    fake.put(`bookmarks/${ID}/users/reader`, { at: 1 });
    fake.put(`analytics/${ID}/daily/2026-12-01`, { reads: 3 });
    fake.put(`users/reader`, { readingList: [ID, "pd-little-nemo"], favorites: [ID] });
    fake.put(`users/reader/seriesProgress/${ID}`, { chaptersRead: 2 });
    fake.put(`users/reader/seriesProgress/pd-little-nemo`, { chaptersRead: 1 });
    fake.put(`users/reader/seriesSubscriptions/${ID}`, { workId: ID });
    fake.put(`users/reader/history/h1`, { mangaId: ID });
    fake.put(`users/reader/history/h2`, { mangaId: "pd-little-nemo" });
    fake.put(`publishedSeries/pd-little-nemo`, { title: "Little Nemo", source: "public_domain", isPublicDomain: true });
    return fake;
  };

  const quiet = console.log; console.log = () => {};
  try {
    const dry = seed();
    const before = dry.paths("").length;
    const plan = await removeWork(dry.db, dry.FieldValue, ID, false);
    assert.equal(dry.paths("").length, before, "dry run deletes nothing");
    assert.equal(JSON.stringify(plan), JSON.stringify({ series: 1, chapters: 1, userDocs: 3, userArrays: 1 }));

    const live = seed();
    await removeWork(live.db, live.FieldValue, ID, true);
    assert.equal(live.paths("").filter((p) => p.includes(ID)).length, 0, "nothing named after the work is left");
    assert.equal(JSON.stringify(live.get("users/reader")), JSON.stringify({ readingList: ["pd-little-nemo"], favorites: [] }));
    assert.ok(live.get("users/reader/history/h2") && live.get("users/reader/seriesProgress/pd-little-nemo"), "other works untouched");
    assert.ok(live.get("publishedSeries/pd-little-nemo"));

    const creator = seed();
    creator.put(`publishedSeries/${ID}`, { title: "Mine", source: "creator", authorId: "creator" });
    await assert.rejects(removeWork(creator.db, creator.FieldValue, ID, true), /refusing/);
    assert.ok(creator.get(`series/${ID}/chapters/part-001`), "a refused removal deletes nothing");
  } finally { console.log = quiet; }
  console.log("remove-pd-comic: all checks passed");
})().catch((e) => { console.error(e); process.exitCode = 1; });

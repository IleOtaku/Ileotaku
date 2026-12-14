"use strict";
// Pure-logic tests for the free-content importers: license gate, dates,
// video source choice, comic page filtering/chaptering, AI short posts and
// the Gutenberg world shelf. No network, no Firestore.
const assert = require("node:assert/strict");
const { classifyLicense, fileDate, pickVideoSource, plainText } = require("./lib/commons.cjs");
const comics = require("./import-public-domain-comics.cjs");
const shorts = require("./import-ai-shorts.cjs");
const { parseGutenbergCatalog, matchShelf, WORLD_SHELF } = require("./classics-catalog.cjs");

const meta = (license, extra = {}) => ({ LicenseShortName: { value: license }, ...extra });

// License gate: only PD, CC0, CC BY, CC BY-SA.
assert.equal(classifyLicense(meta("Public domain")).kind, "pd");
assert.equal(classifyLicense(meta("PD-US-expired")).kind, "pd");
assert.equal(classifyLicense(meta("CC0")).kind, "cc0");
assert.equal(classifyLicense(meta("CC BY 4.0")).kind, "by");
assert.equal(classifyLicense(meta("CC BY-SA 3.0")).kind, "by-sa");
for (const bad of ["CC BY-NC 4.0", "CC BY-NC-SA 2.0", "CC BY-ND 4.0", "GFDL", "Fair use", "", "Copyrighted"])
  assert.equal(classifyLicense(meta(bad)).ok, false, bad);
assert.equal(classifyLicense(undefined).ok, false);

assert.equal(plainText('<a href="x">Jane &amp; <b>Doe</b></a>'), "Jane & Doe");

// Dates from title first, then DateTimeOriginal.
assert.equal(fileDate("File:Little Nemo 1906-03-04.jpg"), "1906-03-04");
assert.equal(fileDate("File:Little_Nemo_1905_10_15.jpg"), "1905-10-15");
assert.equal(fileDate("File:Nemo page.jpg", { DateTimeOriginal: { value: "<time>1907</time>" } }), "1907-00-00");
assert.equal(fileDate("File:Nemo page.jpg", {}), null);

// Video source: MP4 ≤720p first, then WebM ≤720p, then a WebM original.
const up = "https://upload.wikimedia.org/x/";
assert.deepEqual(pickVideoSource({ derivatives: [
  { src: up + "a.1080p.mp4", type: "video/mp4", height: 1080 },
  { src: up + "a.720p.webm", type: 'video/webm; codecs="vp9"', height: 720 },
  { src: up + "a.480p.mp4", type: "video/mp4", height: 480 },
] }), { url: up + "a.480p.mp4", type: "video/mp4", height: 480 });
assert.equal(pickVideoSource({ derivatives: [{ src: up + "a.720p.webm", type: "video/webm", height: 720 }] }).type, "video/webm");
assert.equal(pickVideoSource({ url: up + "o.webm", mime: "video/webm", derivatives: [] }).url, up + "o.webm");
assert.equal(pickVideoSource({ url: "https://evil.example/o.webm", mime: "video/webm" }), null);
assert.equal(pickVideoSource({ derivatives: [{ src: "https://evil.example/a.mp4", type: "video/mp4", height: 360 }] }), null);

// Comics: page filter.
const nemo = comics.CATALOG.find((w) => w.id === "pd-little-nemo");
const page = (license = "Public domain", extra = {}) => ({
  mime: "image/jpeg", width: 1800, height: 2400, thumburl: up + "thumb.jpg", extmetadata: meta(license), ...extra,
});
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1906-03-04.jpg", page(), 2026), null);
assert.match(comics.rejectReason(nemo, "File:Little Nemo 1906-03-04.jpg", page("CC BY-SA 4.0"), 2026), /license/);
assert.equal(comics.rejectReason(nemo, "File:Little Nemo mural Cincinnati 2016.jpg", page(), 2026), "not a comic page");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1925-01-01.jpg", page(), 2026), "outside 1905–1914");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo strip.jpg", page(), 2026), "undated");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1906-03-04.jpg", page("Public domain", { width: 400, height: 500 }), 2026), "too small");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1906-03-04.jpg", page("Public domain", { thumburl: "https://evil.example/t.jpg" }), 2026), "no image url");
assert.equal(comics.rejectReason({ ...nemo, creatorDied: 1960 }, "File:Little Nemo 1906-03-04.jpg", page(), 2026), "creator died too recently");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1906.pdf", page("Public domain", { mime: "application/pdf" }), 2026), "not a comic page");
// Every catalog creator is past life+70 today, and every id is unique and prefixed.
for (const work of comics.CATALOG) {
  assert.ok(work.creatorDied + 70 < 2026, work.id);
  assert.match(work.id, /^pd-[a-z0-9-]+$/);
}
assert.equal(new Set(comics.CATALOG.map((w) => w.id)).size, comics.CATALOG.length);

// Comics: chaptering sorts by date and groups 10 pages.
const pages = Array.from({ length: 23 }, (_, i) => ({
  title: "p" + i, date: `1906-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`,
  image: up + i + ".jpg", source: "https://commons.wikimedia.org/wiki/File:p" + i,
}));
const chapters = comics.planChapters(pages);
assert.equal(chapters.length, 3);
assert.deepEqual(chapters.map((c) => c.images.length), [10, 10, 3]);
assert.ok(chapters[0].title.includes("1906"));
const undated = comics.planChapters(pages.map((p) => ({ ...p, date: null })));
assert.equal(undated[1].title, "Part 2");
assert.equal(comics.formatDate("1905-10-15"), "Oct 15, 1905");

// AI shorts: filter.
const video = (license = "CC0", extra = {}) => ({
  mime: "video/webm", duration: 12, url: up + "v.webm", thumburl: up + "v.jpg",
  descriptionurl: "https://commons.wikimedia.org/wiki/File:Sunset.webm",
  derivatives: [{ src: up + "v.480p.mp4", type: "video/mp4", height: 480 }],
  extmetadata: meta(license, { Artist: { value: "<a>Maker</a>" } }), ...extra,
});
assert.equal(shorts.rejectReason("File:Sunset city.webm", video()), null);
assert.match(shorts.rejectReason("File:Sunset city.webm", video("CC BY-NC 4.0")), /license/);
assert.equal(shorts.rejectReason("File:Deepfake of a celebrity.webm", video()), "real person / unsafe title");
assert.equal(shorts.rejectReason("File:Trump dancing.webm", video()), "real person / unsafe title");
assert.match(shorts.rejectReason("File:Long.webm", video("CC0", { duration: 900 })), /length/);
assert.equal(shorts.rejectReason("File:Picture.png", video("CC0", { mime: "image/png" })), "not a video");
assert.equal(shorts.rejectReason("File:No source.webm", video("CC0", { url: "https://evil.example/v.webm", derivatives: [] })), "no playable source");
assert.ok(shorts.EXCLUDED_SUBCATS.test("Category:Deep Nostalgia"));
assert.ok(shorts.EXCLUDED_SUBCATS.test("Category:Deepfakes"));

// AI shorts: post shape.
const post = shorts.buildPost("File:Sunset city.webm", video("CC BY 4.0"), "2026-12-14T10:00:00.000Z");
assert.equal(post.uid, shorts.CURATOR.uid);
assert.equal(post.aiGenerated, true);
assert.equal(post.mediaType, "video");
assert.equal(post.isDraft, false);
assert.equal(post.videoUrl, up + "v.480p.mp4");
assert.equal(post.videoPosterUrl, up + "v.jpg");
assert.equal(post.videoDuration, 12);
assert.equal(post.disableDownloads, true);
assert.equal(post.isVerified, false);
assert.equal(post.importedFrom.license, "CC BY 4.0");
assert.equal(post.importedFrom.artist, "Maker");
assert.match(post.content, /^Sunset city 🤖 Made by Maker\. CC BY 4\.0\. Source: Wikimedia Commons\. #AIshorts$/);
assert.ok(post.content.length <= 500);
assert.ok(post.searchTokens.includes("sunset") && post.searchTokens.includes("su") && post.searchTokens.includes("aishorts"));
assert.ok(post.searchTokens.length <= 200);
assert.equal(shorts.postId("File:A.webm"), shorts.postId("File:A.webm"));
assert.notEqual(shorts.postId("File:A.webm"), shorts.postId("File:B.webm"));
assert.match(shorts.postId("File:A.webm"), /^commons-ai-[0-9a-f]{16}$/);
assert.ok(shorts.caption({ title: "File:" + "x".repeat(900) + ".webm", artist: "y".repeat(300), license: "CC0" }).length <= 500);

// World shelf: title AND author must match; ineligible authors never match.
const csv = "Text#,Type,Issued,Title,Language,Authors,Subjects\n" +
  '34655,Text,2010-01-01,"Folk Stories from Southern Nigeria, West Africa",en,"Dayrell, Elphinstone, 1869-1917; Lang, Andrew, 1844-1912 [Contributor]",Folklore\n' +
  '1210,Text,2000-01-01,"Kwaidan: Stories and Studies of Strange Things",en,"Hearn, Lafcadio, 1850-1904",Ghosts\n' +
  '9999,Text,2000-01-01,"Kwaidan",en,"Someone Else, 1850-1904",Ghosts\n' +
  '8868,Text,2000-01-01,"Botchan (Master Darling)",en,"Natsume, Soseki, 1867-1916; Morri, Yasotaro [Translator]",Fiction\n' +
  '50,Text,2000-01-01,"Kwaidan",en,"Hearn, Lafcadio, 1850-1904",Ghosts\n';
const { books, missing } = matchShelf(parseGutenbergCatalog(csv, Infinity));
assert.deepEqual(books.map((b) => b.id).sort((a, b) => a - b), [50, 34655]);
assert.ok(books.find((b) => b.id === 50).shelfGenres.includes("Horror"));
assert.ok(missing.some((m) => /Botchan/.test(m)), "a translator with no dates keeps the book out");
assert.ok(WORLD_SHELF.every((e) => e.title instanceof RegExp && e.author instanceof RegExp && e.genres.length > 0));

console.log("Free-content importer tests passed.");

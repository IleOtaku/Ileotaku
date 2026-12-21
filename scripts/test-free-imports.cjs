"use strict";
// Pure-logic tests for the free-content importers: license gate, dates,
// video source choice, comic page filtering/chaptering, AI short posts and
// the Gutenberg world shelf. No network, no Firestore.
const assert = require("node:assert/strict");
const { classifyLicense, fileDate, pickVideoSource, plainText, cleanUploadUrl, retryDelayMs, titleBatches } = require("./lib/commons.cjs");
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
assert.equal(cleanUploadUrl("https://upload.wikimedia.org/a/b.jpg?utm_source=commons.wikimedia.org"), "https://upload.wikimedia.org/a/b.jpg");
assert.equal(cleanUploadUrl("https://evil.example/b.jpg?x=1"), "https://evil.example/b.jpg?x=1");
assert.equal(retryDelayMs("30", 0), 30000);
assert.equal(retryDelayMs(null, 2), 20000);
assert.equal(retryDelayMs("9999", 0), 120000);
// Long (Japanese) titles are split so the request URL stays short; 50 per batch at most.
const longTitles = Array.from({ length: 60 }, (_, i) => "File:北斎漫画 第" + i + "編 " + "あ".repeat(40) + ".jpg");
const batches = titleBatches(longTitles);
assert.ok(batches.length > 2 && batches.every((b) => encodeURIComponent(b.join("|")).length <= 5200));
assert.deepEqual(batches.flat(), longTitles);
assert.deepEqual(titleBatches(Array.from({ length: 120 }, (_, i) => "File:" + i)).map((b) => b.length), [50, 50, 20]);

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
assert.equal(comics.rejectReason(nemo, "File:Little Nemo strip.jpg", page(), 2026), "not a dated strip");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1906-03-04.jpg", page("Public domain", { width: 400, height: 500 }), 2026), "too small");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1906-03-04.jpg", page("Public domain", { thumburl: "https://evil.example/t.jpg" }), 2026), "no image url");
assert.equal(comics.rejectReason({ ...nemo, creatorDied: 1960 }, "File:Little Nemo 1906-03-04.jpg", page(), 2026), "creator died too recently");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1906.pdf", page("Public domain", { mime: "application/pdf" }), 2026), "not a comic page");
// A still from a 1916 animated short filed under the strip's category is not a page.
const kat = comics.CATALOG.find((w) => w.id === "pd-krazy-kat");
assert.equal(comics.rejectReason(kat, "File:Krazy Kat Bugologist.jpg", page("Public domain", { categories: ["Krazy Kat", "1916 animated films"] }), 2026), "film still / photo / object");
// Seen in the production dry run: film titles with no film category, books, postcards and crops.
assert.equal(comics.rejectReason(kat, "File:Krazy Kat Goes A-Wooing.jpg", page(), 2026), "not a dated strip");
assert.equal(comics.rejectReason(kat, "File:All the Funny Folks - page 42-43 (Biedermann).jpg", page(), 2026), "not a dated strip");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo postcard 2.jpg", page(), 2026), "not a comic page");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1905-11-26 middle five panels.jpg", page(), 2026), "not a comic page");
assert.equal(comics.rejectReason(kat, "File:Krazy Kat 1917-11-04 original cropped.png", page(), 2026), "not a comic page");
assert.equal(comics.rejectReason(nemo, "File:Little Nemo 1905-11-26.jpg", page(), 2026), null);
// Seen in the second production dry run: later artists' strips, ephemera and theme-park photos.
const yk = comics.CATALOG.find((w) => w.id === "pd-yellow-kid");
assert.equal(comics.rejectReason(yk, "File:Katzenjammer Kids (1898-03-27).jpg", page(), 2026), "later artist");
assert.equal(comics.rejectReason(yk, "File:Claim for copyright on The Yellow Dugan Kid.jpg", page(), 2026), "not this work");
assert.equal(comics.rejectReason(yk, "File:Yellow Kid 1898-01-09.jpg", page("Public domain", { extmetadata: { ...meta("Public domain"), Artist: { value: "Rudolph Dirks" } } }), 2026), "later artist");
assert.equal(comics.rejectReason(yk, "File:Yellow Kid 1898-01-09.jpg", page(), 2026), null);
const hh = comics.CATALOG.find((w) => w.id === "pd-happy-hooligan");
assert.equal(comics.rejectReason(hh, "File:Such a Mix-Up (Opper, Dirks, Swinnerton, Dirks).jpg", page(), 2026), "not a dated strip");
assert.equal(comics.rejectReason(hh, "File:Happy Hooligan 1905-04-09.jpg", page(), 2026), null);
const mm = comics.CATALOG.find((w) => w.id === "pd-max-und-moritz");
assert.equal(comics.rejectReason(mm, "File:Coaster Efteling.jpg", page(), 2026), "not a dated strip");
assert.equal(comics.rejectReason(mm, "File:Gatersleben - 50Pf. 1921 (2)a.png", page(), 2026), "not a dated strip");
assert.equal(comics.rejectReason(mm, "File:Max und Moritz (Busch) 012.png", page(), 2026), null);
const deduped = comics.onePerDate([
  { title: "a.gif", date: "1917-12-24", width: 900 }, { title: "a.png", date: "1917-12-24", width: 1800 }, { title: "b", date: "1917-12-30", width: 1000 },
]);
assert.deepEqual(deduped.map((p) => p.title).sort(), ["a.png", "b"]);
assert.equal(comics.rejectReason(kat, "File:Krazy Kat 1922-06-25.jpg", page("Public domain", { categories: ["Krazy Kat comic strips"] }), 2026), null);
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
// Seen in the first production dry run: a real murder victim, government propaganda.
assert.equal(shorts.rejectReason("File:A.I. of Murder Victim Christopher Pelkey Makes His Own Impact Statement at Sentencing.webm", video()), "real person / unsafe title");
assert.equal(shorts.rejectReason("File:21x25 - Súper Bigote Consulta Popular 23 de Noviembre.webm", video()), "real person / unsafe title");
assert.equal(shorts.rejectReason("File:20x25 - Súper Bigote.webm", video("Public domain", { categories: ["Súper Bigote", "Propaganda in Venezuela"] })), "unsafe category");
assert.equal(shorts.rejectReason("File:Dancer.webm", video("CC0", { categories: ["AI-generated videos of real people"] })), "unsafe category");
assert.equal(shorts.rejectReason("File:Koi.webm", video("CC0", { categories: ["Videos by Sora", "Fish in art"] })), null);
assert.equal(shorts.rejectReason("File:De la pistola más chiquita al portaaviones, todas las armas hacen lo mismo.webm", video()), "real person / unsafe title");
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

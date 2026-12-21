#!/usr/bin/env node
"use strict";
/**
 * Imports public-domain comics and early manga from Wikimedia Commons so they
 * can be read in IleOtaku's own comic reader (no redirect to another site).
 *
 * What may be imported is decided per file from Commons' machine-readable
 * license: only files marked public domain or CC0 pass. Each work in CATALOG
 * also states its creator's death year, and the work is refused unless it is
 * at least 70 years after that death (the life+70 rule used by Nigeria, the
 * EU and the UK; the US has also passed the publication years used here).
 *
 * Safe default: DRY RUN. Writing needs --apply --confirm-pd-comics-import and
 * FIREBASE_SERVICE_ACCOUNT. Create-only: a work that already exists is left alone.
 * Images are hotlinked from upload.wikimedia.org, as Pepper&Carrot's are from
 * its author's site; nothing is uploaded to our paid storage.
 *
 * Options: --work=<id> (one work only), --max-pages=<n> (cap per work).
 */
const { classifyLicense, collectFiles, fileDetails, fileDate, plainText, searchCategories } = require("./lib/commons.cjs");

const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-pd-comics-import");
const ONLY = process.argv.find((a) => a.startsWith("--work="))?.slice(7) || null;
const MAX_ARG = process.argv.find((a) => a.startsWith("--max-pages="));
const MAX_PAGES = MAX_ARG ? Math.min(400, Math.max(1, Number(MAX_ARG.slice(12)) || 300)) : 300;
const PAGES_PER_CHAPTER = 10;
const MIN_PAGES = 6;
const PROJECT_ID = "ileotaku-17a2d";
// Only when run directly: scripts/remove-pd-comic.cjs requires this file with its own --apply.
if (require.main === module && APPLY && !CONFIRM) throw new Error("Explicit --confirm-pd-comics-import required to write Firestore.");

/** Things in a comic's category that are not pages of the comic itself. */
const NOT_A_PAGE = /postcard|\bcover\b|cropped|\bcrop\b|\bpanels?\b|detail|\bdet\b|mural|statue|sculpture|photograph|\bphoto\b|exhibit|poster|stamp|logo|book ?cover|dvd|\bfilm\b|movie|theat|animation|signature|portrait|grave|plaque|advert|\bad\b|shoe|toy|figurine|doll|merchandise|\.(pdf|djvu|ogv|webm|ogg|svg)$/i;

/** Commons categories on a file that mean it is a film still, photo or object, not a comic page. */
const NOT_A_PAGE_CATEGORY = /film|animat|movie|cartoon short|theatrical|video|photograph|mural|statue|sculpture|merchandis|toy|museum exhibit/i;

// Each work lists every Commons category name it may be filed under; names
// that don't exist simply return nothing.
const CATALOG = [
  {
    id: "pd-little-nemo", title: "Little Nemo in Slumberland", creator: "Winsor McCay", creatorDied: 1934,
    categories: ["Category:Little Nemo in Slumberland"], depth: 2, years: [1905, 1914],
    // Only full Sunday pages named by date ("Little Nemo 1905-10-15"), one per date.
    titlePattern: /Little Nemo[^/]*\d{4}[-_ ]\d{1,2}[-_ ]\d{1,2}/i, onePerDate: true,
    genres: ["Fantasy", "Classics", "Adventure"],
    description: "Winsor McCay's landmark Sunday comic (1905–1914): every night young Nemo dreams his way into Slumberland. Public domain.",
    contentNote: "A historical work: some early pages contain racial caricatures typical of the period.",
  },
  {
    id: "pd-rarebit-fiend", title: "Dream of the Rarebit Fiend", creator: "Winsor McCay", creatorDied: 1934,
    categories: ["Category:Dream of the Rarebit Fiend"], depth: 1, years: [1904, 1913],
    titlePattern: /Rarebit Fiend[^/]*\d{4}[-_ ]\d{1,2}[-_ ]\d{1,2}/i, onePerDate: true,
    genres: ["Comedy", "Classics", "Supernatural"],
    description: "Winsor McCay's surreal newspaper strip: each night someone eats cheese on toast and has a very strange dream. Public domain.",
    contentNote: "A historical work: some strips reflect attitudes of the period.",
  },
  {
    id: "pd-little-sammy-sneeze", title: "Little Sammy Sneeze", creator: "Winsor McCay", creatorDied: 1934,
    categories: ["Category:Little Sammy Sneeze"], depth: 1, years: [1904, 1906],
    titlePattern: /Sammy Sneeze[^/]*\d{4}[-_ ]\d{1,2}[-_ ]\d{1,2}/i, onePerDate: true,
    genres: ["Comedy", "Classics"],
    description: "Winsor McCay's one-joke masterpiece: every week, Sammy's sneeze wrecks everything around him. Public domain.",
  },
  {
    id: "pd-krazy-kat", title: "Krazy Kat", creator: "George Herriman", creatorDied: 1944,
    categories: ["Category:Krazy Kat"], depth: 1, years: [1913, 1930],
    // The category also holds stills from the 1916 animated shorts; dated strips only.
    titlePattern: /Krazy Kat[^/]*\d{4}[-_ ]\d{1,2}[-_ ]\d{1,2}/i, onePerDate: true,
    genres: ["Comedy", "Classics"],
    description: "George Herriman's poetic, absurd strip about Krazy, Ignatz the mouse and Offissa Pupp. Strips published up to 1930; public domain.",
  },
  {
    id: "pd-choju-giga", title: "Chōjū-giga: Scrolls of Frolicking Animals", creator: "Attributed to Toba Sōjō", creatorDied: 1140,
    categories: ["Category:Chōjū-jimbutsu-giga", "Category:Chōjū-jinbutsu-giga", "Category:Chōjū-giga"], depth: 1, years: null,
    genres: ["Classics", "Comedy"], language: "Wordless",
    description: "Twelfth-century Japanese picture scrolls of rabbits, frogs and monkeys at play, often called the oldest ancestor of manga. Public domain.",
  },
  {
    id: "pd-kitazawa-rakuten", title: "Kitazawa Rakuten: Early Manga", creator: "Kitazawa Rakuten", creatorDied: 1955,
    categories: ["Category:Rakuten Kitazawa", "Category:Kitazawa Rakuten", "Category:Tokyo Puck"], depth: 1, years: [1895, 1930],
    genres: ["Comedy", "Classics"], language: "Japanese",
    description: "Cartoons and comic strips by Kitazawa Rakuten, the first professional manga artist in Japan, including pages from his magazine Tokyo Puck. Public domain.",
  },
  {
    id: "pd-okamoto-ippei", title: "Okamoto Ippei: Manga Manga", creator: "Okamoto Ippei", creatorDied: 1948,
    categories: ["Category:Ippei Okamoto", "Category:Okamoto Ippei"], depth: 1, years: [1905, 1930],
    genres: ["Comedy", "Classics"], language: "Japanese",
    description: "Comic drawings by Okamoto Ippei, who popularised the manga-manga (comic story) form in 1910s–20s Japan. Public domain.",
  },
  {
    id: "pd-yellow-kid", title: "The Yellow Kid (Hogan's Alley)", creator: "Richard F. Outcault", creatorDied: 1928,
    categories: ["Category:The Yellow Kid", "Category:Hogan's Alley", "Category:Hogan's Alley (comic strip)", "Category:Yellow Kid"], depth: 1, years: [1894, 1898],
    titleExclude: /Claim for copyright|sheet music|Shults/i,
    genres: ["Comedy", "Classics"],
    description: "Richard F. Outcault's Yellow Kid, the bald, grinning street kid whose full-colour Sunday panels helped invent the newspaper comic. Public domain.",
    contentNote: "A historical work: some panels contain ethnic caricatures typical of the period.",
  },
  {
    id: "pd-buster-brown", title: "Buster Brown", creator: "Richard F. Outcault", creatorDied: 1928,
    categories: ["Category:Buster Brown (comic strip)", "Category:Buster Brown comic strips", "Category:Buster Brown"], depth: 1, years: [1902, 1921],
    titlePattern: /Buster Brown/i, titleExclude: /Chorus girls|Boy Scout|Valentine/i, onePerDate: true,
    genres: ["Comedy", "Classics", "Slice of Life"],
    description: "A rich, mischievous boy, his dog Tige and a prank every Sunday, each ending in a solemn resolution he will break next week. Public domain.",
    contentNote: "A historical work: some strips reflect attitudes of the period.",
  },
  {
    id: "pd-happy-hooligan", title: "Happy Hooligan", creator: "Frederick Burr Opper", creatorDied: 1937,
    categories: ["Category:Happy Hooligan"], depth: 1, years: [1900, 1930],
    titlePattern: /Happy Hooligan/i, titleExclude: /Cocoliche|all fun show|PlayRibbon/i,
    genres: ["Comedy", "Classics"],
    description: "Frederick Burr Opper's good-hearted tramp with a tin can for a hat, whose kindness lands him in trouble every single time. Public domain.",
    contentNote: "A historical work: some strips reflect attitudes of the period.",
  },
  {
    id: "pd-upside-downs", title: "The Upside-Downs", creator: "Gustave Verbeek", creatorDied: 1937,
    categories: ["Category:The Upside-Downs of Little Lady Lovekins and Old Man Muffaroo", "Category:The Upside Downs", "Category:Gustave Verbeek"], depth: 1, years: [1903, 1905],
    genres: ["Fantasy", "Classics", "Comedy"],
    description: "Gustave Verbeek's impossible comic: read six panels, turn the page upside down, and the same drawings tell the second half of the story. Public domain.",
  },
  {
    id: "pd-max-und-moritz", title: "Max and Moritz", creator: "Wilhelm Busch", creatorDied: 1908,
    categories: ["Category:Max und Moritz", "Category:Max and Moritz"], depth: 1, years: null,
    // Only Busch's own plates: the categories also hold banknotes, photos and theme-park rides.
    titlePattern: /^File:Max und Moritz (\(Busch\) \d+|tinted \d+)/i,
    genres: ["Comedy", "Classics"], language: "German",
    description: "Wilhelm Busch's 1865 picture story of two boys and their seven pranks, a grandparent of the comic strip. Public domain.",
    contentNote: "A historical work for adults' and older readers' interest: the pranks end harshly.",
  },
  {
    id: "pd-shigisan-engi", title: "Legends of Mount Shigi (Shigisan Engi Emaki)", creator: "Unknown court painter", creatorDied: 1200,
    categories: ["Category:Shigisan-engi emaki", "Category:Shigisan Engi Emaki", "Category:Shigisan engi emaki"], depth: 1, years: null,
    genres: ["Classics", "Supernatural"], language: "Wordless",
    description: "Twelfth-century Japanese picture scrolls: a monk's flying alms bowl carries away a rich man's storehouse. Continuous visual storytelling centuries before manga. Public domain.",
  },
  {
    id: "pd-ban-dainagon", title: "The Tale of Great Minister Ban (Ban Dainagon Emaki)", creator: "Attributed to Tokiwa Mitsunaga", creatorDied: 1200,
    categories: ["Category:Ban Dainagon Ekotoba", "Category:Ban Dainagon emaki", "Category:Ban Dainagon Ekotoba Emaki"], depth: 1, years: null,
    genres: ["Classics", "Mystery", "Drama"], language: "Wordless",
    description: "A late-twelfth-century scroll about the burning of Kyoto's Ōtenmon gate and the plot behind it, with crowds, chases and a palace intrigue drawn like an action sequence. Public domain.",
  },
];

/**
 * Works taken off the site on purpose. They must never come back through this
 * importer; scripts/remove-pd-comic.cjs deletes what was already imported.
 */
const REMOVED_WORKS = ["pd-hokusai-manga"];
if (CATALOG.some((w) => REMOVED_WORKS.includes(w.id))) throw new Error("A removed work is back in CATALOG.");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  if (!m) return String(y);
  return d ? `${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${y}`;
}

/** Artists who shared pages with these strips but died too recently for their work to be public domain. */
const LATER_HANDS = /Katzenjammer|\bDirks\b|Swinnerton/i;

/** Why a file is not a usable page of `work`, or null when it is. */
function rejectReason(work, title, info, nowYear) {
  if (work.creatorDied + 70 >= nowYear) return "creator died too recently";
  if (!info) return "no file info";
  if (NOT_A_PAGE.test(title)) return "not a comic page";
  if (Array.isArray(info.categories) && info.categories.some((c) => NOT_A_PAGE_CATEGORY.test(c))) return "film still / photo / object";
  if (work.titlePattern && !work.titlePattern.test(title)) return "not a dated strip";
  if (work.titleExclude && work.titleExclude.test(title)) return "not this work";
  // Shared pages often carry strips by artists who died after 1955 (still in copyright).
  if (LATER_HANDS.test(title) || LATER_HANDS.test(plainText(info.extmetadata?.Artist?.value) ?? "")) return "later artist";
  if (!/^image\/(jpeg|png|tiff|gif)$/i.test(String(info.mime))) return "not an image";
  const license = classifyLicense(info.extmetadata);
  if (!license.ok || (license.kind !== "pd" && license.kind !== "cc0")) return "license " + license.label;
  if (!(Number(info.width) >= 900 || Number(info.height) >= 900)) return "too small";
  if (typeof info.thumburl !== "string" || !info.thumburl.startsWith("https://upload.wikimedia.org/")) return "no image url";
  if (work.years) {
    const date = fileDate(title, info.extmetadata);
    const year = date ? Number(date.slice(0, 4)) : NaN;
    if (!Number.isInteger(year)) return "undated";
    if (year < work.years[0] || year > work.years[1]) return "outside " + work.years.join("–");
  }
  return null;
}

/** One page per strip date: the widest scan wins (several uploads of the same Sunday are common). */
function onePerDate(pages) {
  const best = new Map();
  for (const p of pages) {
    const key = p.date ?? p.title;
    const current = best.get(key);
    if (!current || p.width > current.width) best.set(key, p);
  }
  return [...best.values()];
}

/** Sorted pages grouped into chapters of PAGES_PER_CHAPTER. */
function planChapters(pages) {
  const sorted = pages.slice().sort((a, b) =>
    (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.title.localeCompare(b.title));
  const chapters = [];
  for (let i = 0; i < sorted.length; i += PAGES_PER_CHAPTER) {
    const group = sorted.slice(i, i + PAGES_PER_CHAPTER);
    const n = chapters.length + 1;
    const first = group[0].date, last = group[group.length - 1].date;
    const dated = first && last && !first.endsWith("-00-00");
    const title = dated
      ? (first === last ? formatDate(first) : `${formatDate(first)} – ${formatDate(last)}`)
      : `Part ${n}`;
    chapters.push({
      chapterNumber: n, title,
      images: group.map((p) => p.image),
      sourceURLs: group.map((p) => p.source),
    });
  }
  return chapters;
}

async function inspectWork(work, nowYear) {
  const found = new Map();
  const skippedCats = [];
  for (const category of work.categories) {
    const { files, skipped } = await collectFiles(category, { depth: work.depth, max: 1500,
      excludeSubcat: /mural|statue|film|movie|animation|exhibit|merchandis|theat|people|portrait|photograph/i });
    skippedCats.push(...skipped);
    for (const f of files) found.set(f, true);
  }
  const titles = [...found.keys()];
  const details = await fileDetails(titles, { width: 1600 });
  const reasons = {};
  const pages = [];
  for (const title of titles) {
    const info = details.get(title);
    const reason = rejectReason(work, title, info, nowYear);
    if (reason) { reasons[reason] = (reasons[reason] ?? 0) + 1; continue; }
    const date = fileDate(title, info.extmetadata);
    pages.push({
      title, date: work.years ? date : null, image: info.thumburl, width: Number(info.width) || 0,
      source: info.descriptionurl || "https://commons.wikimedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_")),
      author: plainText(info.extmetadata?.Artist?.value),
    });
  }
  const kept = work.onePerDate ? onePerDate(pages) : pages;
  if (kept.length < pages.length) reasons["duplicate date"] = pages.length - kept.length;
  return { titles, pages: kept.slice(0, MAX_PAGES), reasons, skippedCats };
}

async function writeWork(db, work, chapters) {
  const ref = db.collection("publishedSeries").doc(work.id);
  if ((await ref.get()).exists) return "exists";
  const now = new Date().toISOString();
  const parent = db.collection("series").doc(work.id);
  try {
    let batch = db.batch(), queued = 0;
    for (const ch of chapters) {
      batch.create(parent.collection("chapters").doc("part-" + String(ch.chapterNumber).padStart(3, "0")), {
        chapterNumber: ch.chapterNumber, title: ch.title, images: ch.images, content: "",
        coinPrice: 0, status: "published", publishedAt: now,
        license: "Public domain", sourceURLs: ch.sourceURLs,
      });
      if (++queued >= 400) { await batch.commit(); batch = db.batch(); queued = 0; }
    }
    if (queued) await batch.commit();
    await ref.create({
      title: work.title, authorId: "", authorName: work.creator,
      description: work.description + (work.contentNote ? " " + work.contentNote : ""),
      ...(work.contentNote ? { contentNote: work.contentNote } : {}),
      coverImage: chapters[0].images[0], genres: work.genres, source: "public_domain",
      format: "comic", language: work.language ?? "English", contentRating: "Everyone", ageRating: "G",
      isClassic: true, isPublicDomain: true, creatorPayoutsEnabled: false,
      publicDomainAuthorDeathYear: work.creatorDied,
      license: "Public domain", originalSourceURL: "https://commons.wikimedia.org/wiki/" + encodeURIComponent(work.categories[0].replace(/ /g, "_")),
      attribution: `${work.title} by ${work.creator}. Public domain scans from Wikimedia Commons.`,
      updateSchedule: "Complete", chapterCount: chapters.length,
      totalReads: 0, totalBookmarks: 0, averageRating: 0, publishedAt: now,
    });
    return "imported";
  } catch (error) {
    await db.recursiveDelete(parent).catch(() => {});
    throw error;
  }
}

async function main() {
  const nowYear = new Date().getUTCFullYear();
  const works = CATALOG.filter((w) => !ONLY || w.id === ONLY);
  if (ONLY && REMOVED_WORKS.includes(ONLY)) throw new Error(ONLY + " was removed from the site and can't be imported again.");
  if (!works.length) throw new Error("No catalog work matches --work=" + ONLY);
  const ready = [];
  for (const work of works) {
    try {
      const { titles, pages, reasons, skippedCats } = await inspectWork(work, nowYear);
      console.log(`\n== ${work.id}: ${work.title} (${work.creator}, d. ${work.creatorDied})`);
      console.log("   files found:", titles.length, "| usable pages:", pages.length);
      if (Object.keys(reasons).length) console.log("   rejected:", JSON.stringify(reasons));
      if (skippedCats.length) console.log("   categories skipped:", skippedCats.slice(0, 8).join("; "));
      // Every page is listed so an admin can review the work before importing it.
      for (const p of pages.slice(0, 80)) console.log("   page:", p.date ?? "", p.title);
      if (pages.length > 80) console.log("   … and", pages.length - 80, "more");
      if (!titles.length) {
        const suggestions = await searchCategories(work.title).catch(() => []);
        console.log("   no files; Commons categories to try:", suggestions.join(" | ") || "none found");
      }
      if (pages.length < MIN_PAGES) { console.log(`   SKIP: fewer than ${MIN_PAGES} usable pages`); continue; }
      const chapters = planChapters(pages);
      console.log("   PASS:", chapters.length, "chapters;", chapters.slice(0, 3).map((c) => c.title).join(" | "));
      ready.push({ work, chapters });
    } catch (error) {
      console.log(`\n== ${work.id}: ERROR ${error.message}`);
    }
  }
  console.log(`\n${ready.length} of ${works.length} works ready (${APPLY ? "APPLY" : "DRY RUN"}).`);
  if (!APPLY) return;
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!secret) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT.");
  const credential = JSON.parse(secret);
  if (credential.project_id !== PROJECT_ID) throw new Error("Wrong Firebase project.");
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = initializeApp({ credential: cert(credential) });
  try {
    const db = getFirestore(app);
    for (const { work, chapters } of ready) console.log(work.id, await writeWork(db, work, chapters));
  } finally { await app.delete(); }
}

if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
module.exports = { CATALOG, REMOVED_WORKS, rejectReason, planChapters, onePerDate, formatDate, writeWork, NOT_A_PAGE, NOT_A_PAGE_CATEGORY };

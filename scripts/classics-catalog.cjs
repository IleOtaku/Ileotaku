"use strict";

/** Official Project Gutenberg CSV fallback when public Gutendex blocks bots.
 * This is NOT a Cloudflare bypass: it reads Gutenberg's published catalog
 * directly, then uses Gutenberg's own ebook text and cover URLs.
 */
const PRIORITY_IDS = [
  1342, 11, 84, 1661, 98, 2701, 174, 76, 74, 345, 43, 1080,
  1232, 5200, 2591, 2542, 1260, 1400, 768, 135, 2600, 1952,
  219, 1497, 4300, 829, 3207, 46, 55, 35, 36, 45, 1184,
  2814, 236, 1727, 203, 207, 215, 514, 2554, 1257, 1322,
  1998, 730, 13707, 145, 158, 100, 165, 244, 205, 2148,
  2097, 110, 41, 25344, 16328, 1399, 161, 105, 121, 1212,
  209, 1023, 157, 141, 120, 113, 138, 148, 152, 153, 130,
  131, 17396, 33283, 1103, 376, 370, 527, 1404, 1660, 930,
  999, 836,
];
const CSV_SOURCE = "https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv";

/** A second shelf, picked for our readers: African and diaspora writing and
 * folktales, Japanese and Korean tales, and popular adventure/fantasy. Each
 * entry is matched by title AND author against Gutenberg's own catalog at run
 * time (no guessed ebook numbers), and still has to pass the usual checks:
 * every listed author dead before 1956, clean text, a real cover.
 */
const WORLD_SHELF = [
  // African and diaspora folktales and writing
  { title: /^Folk Stories from Southern Nigeria/i, author: /Dayrell/i, genres: ["Folklore", "Classics"] },
  { title: /^Ikom Folk Stories/i, author: /Dayrell/i, genres: ["Folklore", "Classics"] },
  { title: /^Where Animals Talk/i, author: /Nassau/i, genres: ["Folklore", "Classics"] },
  { title: /^West African Folk-?Tales/i, author: /Barker/i, genres: ["Folklore", "Classics"] },
  { title: /^South-?African Folk-?Tales/i, author: /Honey/i, genres: ["Folklore", "Classics"] },
  { title: /^Hausa Folk-?Lore/i, author: /Tremearne/i, genres: ["Folklore", "Classics"] },
  { title: /^Myths and Legends of the Bantu/i, author: /Werner/i, genres: ["Mythology", "Folklore"] },
  { title: /^The Interesting Narrative of the Life of Olaudah Equiano/i, author: /Equiano/i, genres: ["Historical", "Classics"] },
  { title: /^Native Life in South Africa/i, author: /Plaatje/i, genres: ["Historical", "Classics"] },
  { title: /^Ethiopia Unbound/i, author: /Hayford/i, genres: ["Drama", "Classics"] },
  { title: /^Up from Slavery/i, author: /Washington, Booker/i, genres: ["Historical", "Classics"] },
  { title: /^Narrative of the Life of Frederick Douglass/i, author: /Douglass/i, genres: ["Historical", "Classics"] },
  { title: /^Incidents in the Life of a Slave Girl/i, author: /Jacobs/i, genres: ["Historical", "Classics"] },
  { title: /^Uncle Remus,? His Songs/i, author: /Harris, Joel Chandler/i, genres: ["Folklore", "Classics"] },
  { title: /^King Solomon's Mines/i, author: /Haggard/i, genres: ["Adventure", "Classics"] },
  // Japan, Korea and China
  { title: /^Kwaidan/i, author: /Hearn/i, genres: ["Horror", "Supernatural", "Folklore"] },
  { title: /^In Ghostly Japan/i, author: /Hearn/i, genres: ["Supernatural", "Folklore"] },
  { title: /^Japanese Fairy Tales/i, author: /Ozaki/i, genres: ["Folklore", "Fantasy"] },
  { title: /^Tales of Old Japan/i, author: /Mitford/i, genres: ["Folklore", "Action"] },
  { title: /^Botchan/i, author: /Natsume/i, genres: ["Slice of Life", "Classics"] },
  { title: /^Korean Tales/i, author: /Allen, Horace/i, genres: ["Folklore", "Classics"] },
  { title: /^Korean Folk Tales/i, author: /Gale|Im, Bang/i, genres: ["Folklore", "Supernatural"] },
  { title: /^Strange Stories from a Chinese Studio/i, author: /P'?u,? Sung|Pu Songling|Giles/i, genres: ["Supernatural", "Folklore"] },
  // Popular adventure, fantasy and horror
  { title: /^The Phantom of the Opera/i, author: /Leroux/i, genres: ["Horror", "Romance"] },
  { title: /^A Princess of Mars/i, author: /Burroughs, Edgar Rice/i, genres: ["Sci-Fi", "Adventure"] },
  { title: /^Tarzan of the Apes/i, author: /Burroughs, Edgar Rice/i, genres: ["Adventure", "Action"] },
  { title: /^The Lost World/i, author: /Doyle/i, genres: ["Adventure", "Sci-Fi"] },
  { title: /^The Wonderful Wizard of Oz/i, author: /Baum/i, genres: ["Fantasy", "Adventure"] },
  { title: /^Peter Pan|^Peter and Wendy/i, author: /Barrie/i, genres: ["Fantasy", "Adventure"] },
  { title: /^The Jungle Book/i, author: /Kipling/i, genres: ["Adventure", "Classics"] },
  { title: /^Carmilla/i, author: /Le Fanu/i, genres: ["Horror", "Supernatural"] },
  { title: /^The Legend of Sleepy Hollow/i, author: /Irving/i, genres: ["Horror", "Supernatural"] },
  { title: /^The King in Yellow/i, author: /Chambers/i, genres: ["Horror", "Supernatural"] },
  { title: /^The Scarlet Pimpernel/i, author: /Orczy/i, genres: ["Action", "Romance"] },
  { title: /^The Prisoner of Zenda/i, author: /Hope, Anthony/i, genres: ["Adventure", "Romance"] },
  { title: /^The Hound of the Baskervilles/i, author: /Doyle/i, genres: ["Mystery", "Classics"] },
];

/** For each WORLD_SHELF entry, the catalog book it names (lowest ebook number wins). */
function matchShelf(books, shelf = WORLD_SHELF) {
  const matches = [], missing = [];
  for (const entry of shelf) {
    const hit = books
      .filter((b) => entry.title.test(b.title) && b.authors.some((a) => entry.author.test(a.name)))
      .sort((a, b) => a.id - b.id)[0];
    if (hit) matches.push({ ...hit, shelfGenres: entry.genres });
    else missing.push(entry.title.source);
  }
  const seen = new Set();
  return { books: matches.filter((b) => !seen.has(b.id) && seen.add(b.id)), missing };
}

/** RFC 4180-ish parser. Gutenberg titles/subjects include quoted commas and
 * sometimes embedded CRLF; splitting the file on newlines corrupts those rows.
 */
function parseCsvRows(csv) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (ch === '"') {
      if (quoted && csv[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      row.push(cell); cell = "";
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && csv[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some(value => value !== "")) rows.push(row);
      row = []; cell = "";
    } else cell += ch;
  }
  if (quoted) throw new Error("Unterminated CSV quoted field");
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function parseGutenbergCatalog(csv, maxCandidates = 300) {
  const rows = parseCsvRows(csv.replace(/^\uFEFF/, ""));
  if (rows.length < 2) throw new Error("Project Gutenberg catalog is empty");
  const keys = rows.shift().map(k => k.trim().toLowerCase());
  const col = name => keys.indexOf(name.toLowerCase());
  const idCol = col("Text#"), authorCol = col("Authors"), titleCol = col("Title");
  const langCol = col("Language"), typeCol = col("Type");
  if ([idCol, authorCol, titleCol, langCol, typeCol].some(x => x < 0))
    throw new Error("Unexpected Project Gutenberg catalog columns");

  const books = [];
  for (const row of rows) {
    const id = Number(row[idCol]);
    if (!Number.isSafeInteger(id) || id < 1 || !/^text$/i.test((row[typeCol] ?? "").trim())) continue;
    const languages = (row[langCol] ?? "").toLowerCase().split(/[;,]/).map(s => s.trim()).filter(Boolean);
    if (!languages.length || languages.some(lang => lang !== "en" && lang !== "fr")) continue;
    const names = (row[authorCol] ?? "").split(";").map(s => s.trim()).filter(Boolean);
    if (!names.length) continue;
    const authors = names.map(name => {
      const match = /(?:^|[ ,])(?:[12]\d{3})\s*-\s*([12]\d{3})(?:\D|$)/.exec(name);
      return { name: name.replace(/,?\s*[12]\d{3}\s*-\s*[12]\d{3}\s*/, "").trim(), death_year: match ? Number(match[1]) : null };
    });
    if (authors.some(a => !a.name || !Number.isInteger(a.death_year) || a.death_year >= 1956)) continue;
    const title = (row[titleCol] ?? "").trim();
    if (!title || title.length > 180) continue;
    books.push({
      id, title, authors, languages, copyright: false,
      formats: {
        "text/plain; charset=utf-8": `https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`,
        "image/jpeg": `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg`,
      },
    });
  }
  const order = new Map(PRIORITY_IDS.map((id, i) => [id, i]));
  books.sort((a, b) => {
    const pa = order.get(a.id) ?? 10000;
    const pb = order.get(b.id) ?? 10000;
    return pa - pb || a.id - b.id;
  });
  return books.slice(0, maxCandidates);
}
function gutenbergTextUrls(book) {
  const urls = [];
  const preferred = Object.entries(book.formats || {})
    .filter(([type, url]) => type.startsWith("text/plain") && typeof url === "string" && !/\.zip(?:$|\?)/i.test(url))
    .map(([, url]) => url.replace(/^http:/, "https:"));
  urls.push(...preferred);
  const id = book.id;
  urls.push(
    `https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`,
    `https://www.gutenberg.org/files/${id}/${id}-0.txt`,
    `https://www.gutenberg.org/files/${id}/${id}.txt`
  );
  return [...new Set(urls)];
}
module.exports = { CSV_SOURCE, WORLD_SHELF, parseCsvRows, parseGutenbergCatalog, gutenbergTextUrls, matchShelf };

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
module.exports = { CSV_SOURCE, parseCsvRows, parseGutenbergCatalog, gutenbergTextUrls };

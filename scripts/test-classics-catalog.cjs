"use strict";
const assert = require("node:assert/strict");
const { parseCsvRows, parseGutenbergCatalog, gutenbergTextUrls } = require("./classics-catalog.cjs");
const csv = 'Text#,Type,Issued,Title,Language,Authors,Subjects\r\n' +
'1342,Text,1998-06-01,"Pride and Prejudice",en,"Austen, Jane, 1775-1817","Fiction, novels"\r\n' +
'84,Text,2002-01-01,"Frankenstein, or the Modern Prometheus",en,"Shelley, Mary Wollstonecraft, 1797-1851","Fiction"\r\n' +
'999,Text,2024-01-01,Private,fr,"Someone, X, 1870-1967",Fiction\r\n' +
'22,Text,2000-01-01,Unknown,en,"Mystery Writer",Fiction\r\n' +
'11,Audio,2000-01-01,Audio,en,"Austen, Jane, 1775-1817",Sound\r\n' +
'200,Text,2000-01-01,Polyglot,"en,es","Austen, Jane, 1775-1817",Fiction\r\n' +
'145,Text,1900-01-01,"A quote ""inside""\na title",fr,"Hugo, Victor, 1802-1885","Subject"\r\n';
assert.equal(parseCsvRows(csv).length, 8);
const parsed = parseGutenbergCatalog(csv);
assert.deepEqual(parsed.map(b => b.id), [1342, 84, 145]);
assert.equal(parsed[0].title, "Pride and Prejudice");
assert.equal(parsed[0].authors[0].death_year, 1817);
assert.equal(parsed[2].title, 'A quote "inside"\na title');
assert.equal(parsed[1].copyright, false);
const urls = gutenbergTextUrls(parsed[0]);
assert.equal(new Set(urls).size, urls.length);
assert.ok(urls.every(url => url.startsWith("https://www.gutenberg.org/")));
assert.throws(() => parseGutenbergCatalog("id,name\n1,A"), /Unexpected/);
console.log("Project Gutenberg official-catalog parser tests passed.");

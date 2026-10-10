"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");

// Static contract regression for Next.js 16: these routes use async params.
// A plain TypeScript/Next build can succeed with params.foo, but at runtime
// it evaluates to undefined and silently breaks reader/profile deep links.
const dynamicPages = [
  "app/story/[workId]/page.tsx",
  "app/story/[workId]/read/[chapterId]/page.tsx",
  "app/manga/[id]/page.tsx",
  "app/creator/[handle]/page.tsx",
  "app/profile/[uid]/page.tsx",
  "app/feed/[postId]/page.tsx",
  "app/collection/[id]/page.tsx",
  "app/messages/[id]/media/page.tsx",
  "app/feed/tag/[tag]/page.tsx",
  "app/creator/certificate/[certId]/page.tsx",
  "app/invite/[code]/page.tsx",
  "app/ref/[code]/page.tsx",
];
for (const path of dynamicPages) {
  const code = fs.readFileSync(path, "utf8");
  assert.match(code, /params:\s*Promise\s*</, path + " must type route params as Promise");
  assert.match(code, /await params\b/, path + " must await route params");
  assert.doesNotMatch(code, /\bparams\.[a-zA-Z_]/, path + " cannot dereference Promise params");
}
const proseReader = fs.readFileSync("components/reader/ProseReaderClient.tsx", "utf8");
assert.match(proseReader, /c\.findIndex\(chapter => chapter\.chapterNumber === initialChapterNumber\)/);
assert.match(proseReader, /getLockConfig\(workId, currentChapter\.chapterNumber - 1/);
const proseDetail = fs.readFileSync("components/reader/ProseDetailClient.tsx", "utf8");
assert.match(proseDetail, /read\/\$\{chapter\.chapterNumber\}/);
console.log("Next.js 16 dynamic-page and prose navigation regression contracts passed.");

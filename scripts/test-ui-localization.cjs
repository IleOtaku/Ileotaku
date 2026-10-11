"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = path => fs.readFileSync(path, "utf8");
const source = read("lib/uiCopy.ts");
const literal = source.match(/export const UI_COPY = (\{[\s\S]*?\}) satisfies Record/);
assert.ok(literal, "Central fixed-interface copy must be accessible.");
const locales = vm.runInNewContext("(" + literal[1] + ")");
const expected = Object.keys(locales.en).sort();
assert.ok(expected.length >= 140, "Translate substantial launch UI surface.");
for (const locale of ["fr", "yo", "sw", "ha"]) {
  assert.deepEqual(Object.keys(locales[locale]).sort(), expected, locale + " must have every interface key");
  for (const key of expected) {
    assert.equal(typeof locales[locale][key], "string");
    assert.ok(locales[locale][key].trim(), locale + " has empty translation for " + key);
  }
}
const pages = [
  "components/layout/Footer.tsx",
  "components/home/HomeClient.tsx",
  "components/feed/FeedClient.tsx",
  "components/feed/FeedSearch.tsx",
  "components/search/SearchClient.tsx",
  "components/stickers/StickerStoreClient.tsx",
  "components/animation/AnimationLibraryClient.tsx",
  "components/profile/ProfileClient.tsx",
  "components/messages/MessagesClient.tsx",
  "components/admin/SuperAdminDashboard.tsx",
  "components/admin/TechnicalDashboard.tsx",
  "components/creator/CreatorDashboardClient.tsx",
  "components/profile/SettingsTab.tsx",
  "components/reader/ReaderClient.tsx",
  "components/manga/MangaDetailClient.tsx",
  "components/landing/Hero.tsx",
  "components/landing/HowItWorks.tsx",
  "components/landing/CreatorSection.tsx",
  "components/landing/PricingPreview.tsx",
];
for (const path of pages) {
  const source = read(path);
  assert.match(source, /useUiText/, path + " must opt into preferred-language copy");
  for (const match of source.matchAll(/\bui\("([^"]+)"\)/g)) {
    assert.ok(Object.hasOwn(locales.en, match[1]), path + " has untranslated phrase: " + match[1]);
  }
}
assert.match(read("lib/i18n.ts"), /LOCALE_CHANGE_EVENT/);
assert.match(read("components/layout/I18nProvider.tsx"), /addEventListener\(LOCALE_CHANGE_EVENT/);
assert.match(read("components/layout/I18nProvider.tsx"), /addEventListener\("storage"/);
assert.match(read("components/profile/SettingsTab.tsx"), /value=\{activeLocale\}/);
assert.doesNotMatch(source, /chapterBody|message\.content|post\.content/, "UI text must not translate user-generated or copyrighted content.");
console.log("Five-language interface dictionary parity, selected page coverage, and instant preference syncing passed.");

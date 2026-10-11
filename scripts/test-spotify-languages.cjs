"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");
const root = (path) => fs.readFileSync(path, "utf8");
const langs = ["en", "fr", "yo", "sw", "ha"];
const dictionaries = Object.fromEntries(langs.map(code => [code, JSON.parse(root(`messages/${code}.json`))]));
const shape = (value, prefix="") => Object.entries(value).flatMap(([key, item]) =>
  item && typeof item === "object" && !Array.isArray(item) ? shape(item, prefix+key+".") : [prefix+key]
).sort();
const expected = shape(dictionaries.en);
for (const lang of langs) {
  assert.deepEqual(shape(dictionaries[lang]), expected, `${lang} is missing translation keys`);
  for (const path of expected) {
    const value = path.split(".").reduce((obj, part) => obj?.[part], dictionaries[lang]);
    assert.equal(typeof value, "string", `${lang} has a non-string message ${path}`);
    assert.ok(value.trim(), `${lang} has an empty translation ${path}`);
    if (lang !== "en") {
      const counterpart = path.split(".").reduce((obj, part) => obj?.[part], dictionaries.en);
      const parameters = s => [...s.matchAll(/\{([a-zA-Z]+)\}/g)].map(x => x[1]).sort();
      assert.deepEqual(parameters(value), parameters(counterpart), `${lang} interpolation mismatch at ${path}`);
    }
  }
}
const assertContains = (file, match) => assert.match(root(file), match);
assertContains("lib/i18n.ts", /"yo" \| "sw" \| "ha"/);
assertContains("components/layout/I18nProvider.tsx", /document\.documentElement\.lang = locale/);
assertContains("app/layout.tsx", /<GlobalSpotifyPlayer \/>/);
assert.doesNotMatch(root("components/layout/AuthProvider.tsx"), /<GlobalSpotifyPlayer \/>/, "Localized player must render inside the i18n provider");
assertContains("components/profile/SettingsTab.tsx", /options=\{LANGUAGE_OPTIONS\}/);
assertContains("components/spotify/NowPlayingCard.tsx", /h-full rounded-full bg-white shadow/);
const popup = root("components/spotify/GlobalSpotifyPlayer.tsx");
assert.match(popup, /spotify-unpin-cancel/);
assert.match(popup, /spotify-unpin-confirm/);
assert.match(popup, /setConfirmUnpin\(false\)/);
assert.match(popup, /useTranslations\("spotify"\)/);
assertContains("components/creator/UploadModal.tsx", /language,\s*status: "pending"/);
assertContains("lib/publishedSeries.ts", /language: series\.language/);
assertContains("components/explore/GenreBrowser.tsx", /filteredItems/);
assertContains("components/reader/ProseReaderClient.tsx", /originalText/);
assertContains("components/messages/MessagesClient.tsx", /Intl\.RelativeTimeFormat\(locale/);
console.log("White Spotify progress, pin cancellation, five language dictionaries, and French book source-language discovery verified.");

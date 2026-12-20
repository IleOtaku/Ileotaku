"use strict";
/** Android visitors get the app, not an installable web app; the prompt stays off busy screens. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { loadTs } = require("./ts-loader.cjs");
const p = loadTs("lib/platform.ts");

const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36";
assert.equal(p.isAndroidUserAgent(android), true);
assert.equal(p.isAndroidUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), false);
assert.equal(p.isAndroidUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131"), false);
assert.equal(p.isAndroidUserAgent(null), false);

for (const path of ["/", "/explore", "/classics", "/pricing", "/profile", "/manga/abc"]) assert.equal(p.promptPlacement(path), "bottom", path);
for (const path of ["/feed", "/feed/post1", "/messages"]) assert.equal(p.promptPlacement(path), "top", path);
for (const path of ["/reader/abc", "/messages/conv1", "/animation/show1", "/admin", "/auth/login", "/download-app", "/story/s1/read"]) assert.equal(p.promptPlacement(path), "none", path);
assert.equal(p.promptPlacement("/animation/browse"), "bottom");

const manifest = fs.readFileSync("app/manifest.ts", "utf8");
assert.match(manifest, /display: android \? "browser" : "standalone"/, "Android must not be offered the installable web app.");
const layout = fs.readFileSync("app/layout.tsx", "utf8");
assert.match(layout, /<GetAppPrompt \/>/);
assert.match(fs.readFileSync("components/layout/NotificationPrompt.tsx", "utf8"), /isAndroidUserAgent\(navigator\.userAgent\)\) return;/);
console.log("Android app prompt tests passed.");

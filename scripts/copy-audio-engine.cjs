"use strict";
/**
 * Copies the noise-cancellation model (GTCRN, MIT licensed, via @sapphi-red/web-noise-suppressor)
 * into public/audio-engine/<version>/ so the browser can load it as an AudioWorklet + WebAssembly
 * file. Runs before `next dev` and `next build`; the output is git-ignored. The version is in the
 * path so a package upgrade never serves a stale cached model. See lib/voiceEngine.ts.
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const pkgDir = path.join(root, "node_modules", "@sapphi-red", "web-noise-suppressor");
const { version } = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
// lib/voiceEngine.ts loads the model from this versioned folder; keep the two in step.
const expected = fs.readFileSync(path.join(root, "lib", "voiceEngine.ts"), "utf8").match(/ENGINE_VERSION = "([^"]+)"/)?.[1];
if (expected !== version) {
  console.error(`[audio-engine] lib/voiceEngine.ts expects ${expected}, but ${version} is installed. Update ENGINE_VERSION.`);
  process.exit(1);
}
const outDir = path.join(root, "public", "audio-engine", version);
fs.mkdirSync(outDir, { recursive: true });
for (const [from, to] of [["dist/gtcrn/workletProcessor.js", "gtcrn-worklet.js"], ["dist/gtcrn.wasm", "gtcrn.wasm"]]) {
  fs.copyFileSync(path.join(pkgDir, from), path.join(outDir, to));
}
console.log(`[audio-engine] GTCRN ${version} -> public/audio-engine/${version}/`);

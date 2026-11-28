"use strict";
/**
 * Minimal loader for exercising real TypeScript server modules in node tests: transpiles on the
 * fly, resolves "@/..." (repo root) and relative imports to .ts/.tsx files, and lets a test
 * replace any module id with a mock. Each loadTs() call gets a fresh module cache.
 */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..");

function resolveFile(id, fromFile) {
  const base = id.startsWith("@/") ? path.join(ROOT, id.slice(2)) : path.resolve(path.dirname(fromFile), id);
  for (const candidate of [base, base + ".ts", base + ".tsx", path.join(base, "index.ts")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  throw new Error("Cannot resolve " + id + " from " + fromFile);
}

function loadTs(entry, mocks = {}, globals = {}) {
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      fileName: file,
    }).outputText;
    const sandbox = {
      module, exports: module.exports, console, Date, Math, JSON, Promise, Error, Map, Set, URL, Buffer,
      AbortSignal, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, structuredClone,
      encodeURIComponent, decodeURIComponent, Number, String, Array, Object, Boolean, RegExp, Symbol,
      process: { env: {} },
      ...globals,
      require(id) {
        if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
        if (id === "server-only") return {};
        if (id === "crypto" || id === "node:crypto") return require("node:crypto");
        if (id.startsWith("@/") || id.startsWith(".")) return load(resolveFile(id, file));
        throw new Error("Unexpected dependency " + id + " in " + path.relative(ROOT, file));
      },
    };
    vm.runInNewContext(js, sandbox, { filename: file });
    return module.exports;
  }
  return load(path.join(ROOT, entry));
}

module.exports = { loadTs, ROOT };

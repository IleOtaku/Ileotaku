"use strict";
/** The post-login `next` path can only point back into this site. */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { safeNextPath, loginHref } = loadTs("lib/authRedirect.ts", {}, {});

assert.equal(safeNextPath("/story/lagos-shadows/read/6"), "/story/lagos-shadows/read/6");
assert.equal(safeNextPath("/manga/x?chapter=2#top"), "/manga/x?chapter=2#top");
for (const bad of [null, undefined, "", "https://evil.example", "//evil.example", "/\\evil.example", "\\\\evil", "javascript:alert(1)", "evil.example/path", "/auth/login", "/auth/signup?next=/x", "/ok\nSet-Cookie: x", "/" + "a".repeat(600)]) {
  assert.equal(safeNextPath(bad), "/reader", `rejects ${JSON.stringify(bad)}`);
}
assert.equal(safeNextPath("/authors/ada"), "/authors/ada", "only the /auth section itself is excluded");
assert.equal(loginHref("/story/a/read/6"), "/auth/login?next=%2Fstory%2Fa%2Fread%2F6");
console.log("Auth redirect: same-site paths only, no open redirect, no auth loops.");

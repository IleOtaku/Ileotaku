"use strict";
const assert = require("node:assert/strict");
const { scrub, topFrame, contextSummary, summarizeErrors, summarizeBugs, parseArgs } = require("./diagnostics-report.cjs");

// Public logs: nothing that identifies a person or unlocks an account survives.
const dirty = "User jane.doe@example.com (uid Xy7pQ2rT9vW3kL8mN4bC) token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N call +234 803 123 4567 at https://ileotaku.com/feed?post=abc&ref=me";
const clean = scrub(dirty);
for (const leak of ["jane.doe", "example.com", "Xy7pQ2rT9vW3kL8mN4bC", "eyJhbGci", "803 123", "post=abc"]) assert.ok(!clean.includes(leak), `leaked ${leak}: ${clean}`);
assert.match(clean, /<email>.*<id>.*<token>.*<number>.*https:\/\/ileotaku\.com\/feed\?<query>/);
assert.equal(scrub("Missing or insufficient permissions."), "Missing or insufficient permissions.", "ordinary messages stay readable");
assert.equal(scrub(undefined), "");

assert.equal(topFrame("Error: x\n    at load (webpack:///./lib/feed.ts:120:9)\n    at y (node_modules/z.js:1:1)"), "lib/feed.ts:120");
assert.equal(topFrame("Error\n    at a (https://ileotaku.com/_next/static/chunks/app/page-abc.js:3:77)"), "app/page-abc.js:3");
assert.equal(topFrame(undefined), "");

assert.equal(contextSummary({ operation: "feed.load", uid: "secret-user", workId: "w1", status: 403 }), "operation=feed.load status=403", "ids in context are never printed");

const now = Date.parse("2026-12-14T00:00:00Z");
const groups = summarizeErrors([
  { message: "Missing or insufficient permissions.", context: { operation: "dm.send" }, uid: "a", createdAt: "2026-12-13T00:00:00Z" },
  { message: "Missing or insufficient permissions.", context: { operation: "dm.send" }, uid: "b", createdAt: "2026-12-10T00:00:00Z" },
  { message: "Missing or insufficient permissions.", context: { operation: "dm.send" }, uid: "a", createdAt: "2026-12-12T00:00:00Z" },
  { message: "Old thing", createdAt: "2026-01-01T00:00:00Z" },
], now, 30);
assert.equal(groups.length, 2);
assert.deepEqual({ ...groups[0] }, { message: "Missing or insufficient permissions.", where: "operation=dm.send", frame: "", count: 3, recent: 3, firstSeen: "2026-12-10T00:00:00Z", lastSeen: "2026-12-13T00:00:00Z", affectedAccounts: 2 });
assert.equal(groups[1].recent, 0, "older problems sort after current ones");
assert.ok(!JSON.stringify(groups).includes('"a"'), "account ids are counted, not printed");

const bugs = summarizeBugs([{ title: "Can't post", description: "mail me at x@y.co", reportedBy: "uid123", reportedByName: "Jane", status: "open", createdAt: "2026-12-01", browserInfo: "Chrome" }]);
assert.equal(bugs[0].description, "mail me at <email>");
assert.ok(!JSON.stringify(bugs).includes("Jane") && !JSON.stringify(bugs).includes("uid123"), "reporters stay anonymous");

assert.deepEqual(parseArgs(["--project-id", "ileotaku-17a2d", "--days", "7"]), { projectId: "ileotaku-17a2d", days: 7, limit: 60 });
console.log("diagnostics report tests passed");

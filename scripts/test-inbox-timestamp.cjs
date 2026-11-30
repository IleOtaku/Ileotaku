"use strict";
/** Conversation-list timestamps stay short enough to never collide with the unread badge. */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const real = (id) => require(id);
const { formatInboxTimestamp: f } = loadTs("lib/utils.ts", { clsx: real("clsx"), "date-fns": real("date-fns"), "tailwind-merge": real("tailwind-merge") }, {});
const now = new Date(2026, 10, 30, 15, 0, 0); // Mon 30 Nov 2026, 15:00 local
const ago = (ms) => new Date(now.getTime() - ms);
assert.equal(f(ago(20_000), now), "now");
assert.equal(f(ago(5 * 60_000), now), "5m");
assert.equal(f(new Date(2026, 10, 30, 9, 5), now), "09:05");
assert.equal(f(new Date(2026, 10, 29, 23, 0), now), "Yesterday");
assert.equal(f(new Date(2026, 10, 26, 12, 0), now), "Thu");
assert.equal(f(new Date(2026, 10, 3, 12, 0), now), "3 Nov");
assert.equal(f(new Date(2025, 0, 9, 12, 0), now), "9 Jan 2025");
assert.equal(f("not a date", now), "");
for (const d of [ago(1), ago(3_000_000), ago(86_400_000 * 3), ago(86_400_000 * 400)]) assert.ok(f(d, now).length <= 11);
console.log("Inbox timestamps: now / 5m / HH:mm / Yesterday / weekday / d MMM [yyyy].");

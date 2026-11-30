"use strict";
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const { formatCount: f } = loadTs("lib/formatCount.ts", {}, {});
for (const [n, s] of [[0, "0"], [7, "7"], [999, "999"], [1000, "1K"], [1234, "1.2K"], [1299, "1.2K"], [9999, "9.9K"], [12_345, "12K"], [999_999, "999K"], [1_000_000, "1M"], [1_250_000, "1.2M"], [2_000_000_000, "2B"], [-5, "0"], [NaN, "0"], [undefined, "0"]]) {
  assert.equal(f(n), s, `${n}`);
}
console.log("Compact counts: 999 / 1.2K / 12K / 1.2M / 2B, rounding down so a count never overstates.");

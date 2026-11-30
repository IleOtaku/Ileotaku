"use strict";
/** /api/gifs keeps the Tenor key server-side and says why GIFs are missing instead of returning nothing. */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");
const mocks = { "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } } };
const load = (env, fetchImpl) => loadTs("app/api/gifs/route.ts", mocks, { process: { env }, Response, URLSearchParams, AbortSignal, console: { error() {} }, fetch: fetchImpl });
const req = (q = "") => new Request(`https://x.test/api/gifs${q ? `?q=${encodeURIComponent(q)}` : ""}`);

(async () => {
  let r = await load({}, async () => { throw new Error("should not call Tenor"); }).GET(req());
  assert.equal(r.status, 503);
  assert.equal((await r.json()).reason, "not_configured");

  r = await load({ TENOR_API_KEY: "bad" }, async () => Response.json({ error: { message: "API key not valid" } }, { status: 400 })).GET(req("cats"));
  assert.equal(r.status, 502);
  assert.equal((await r.json()).reason, "key_rejected");

  let calledUrl = "";
  r = await load({ NEXT_PUBLIC_TENOR_API_KEY: "good" }, async (url) => {
    calledUrl = String(url);
    return Response.json({ results: [
      { id: "1", content_description: "cat", media_formats: { gif: { url: "https://media.tenor.com/a.gif", dims: [200, 100] }, tinygif: { url: "https://media.tenor.com/a-t.gif", dims: [100, 50] } } },
      { id: "2", content_description: "broken", media_formats: {} },
    ] });
  }).GET(req("dancing cat"));
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.match(calledUrl, /\/search\?.*q=dancing\+cat/);
  assert.match(calledUrl, /key=good/, "older NEXT_PUBLIC_ key still works");
  assert.deepEqual(body.gifs, [{ id: "1", previewUrl: "https://media.tenor.com/a-t.gif", fullUrl: "https://media.tenor.com/a.gif", width: 200, height: 100, description: "cat" }]);

  r = await load({ TENOR_API_KEY: "k" }, async (url) => { calledUrl = String(url); return Response.json({ results: [] }); }).GET(req());
  assert.match(calledUrl, /\/featured\?/, "no search → featured GIFs");
  console.log("GIF route: key stays server-side; missing/rejected keys are reported; results mapped; featured when empty.");
})().catch((e) => { console.error(e); process.exitCode = 1; });

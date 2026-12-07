#!/usr/bin/env node
"use strict";
/**
 * Read-only operator tool: resolves candidate rightsholder YouTube channels and
 * lists their public playlists so a human can choose what to curate. Writes
 * nothing anywhere. Usage: node scripts/discover-official-anime.js [@handle ...]
 */
const DEFAULT = [
  "@AnimeonTMSOfficialChannel", "@GundamInfo", "@TencentVideoAnimation",
  "@YoukuAnimation", "@MADEBYBILIBILI", "@iQIYIAnimation", "@YuewenAnimation",
  "@ToeiAnimation", "@RetroCrush", "@Crunchyroll", "@MuseAsia", "@AniOneAsia",
  "@KundaKids", "@SuperSema", "@UbongoKids", "@AkiliandMe", "@TezukaProductions",
];
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  Cookie: "CONSENT=YES+cb; SOCS=CAI",
};
async function get(url) {
  const r = await fetch(url, { headers: HEADERS, redirect: "follow" });
  return { status: r.status, url: r.url, text: await r.text() };
}
function initialData(html) {
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s) || html.match(/window\["ytInitialData"\] = (\{.*?\});/s);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
function walk(node, fn) {
  if (!node || typeof node !== "object") return;
  fn(node);
  for (const v of Object.values(node)) walk(v, fn);
}
function textOf(t) {
  if (!t) return "";
  if (typeof t === "string") return t;
  if (t.simpleText) return t.simpleText;
  if (t.content) return t.content;
  if (Array.isArray(t.runs)) return t.runs.map(r => r.text).join("");
  return "";
}
async function channel(handle) {
  const base = handle.startsWith("http") ? handle : "https://www.youtube.com/" + handle;
  const page = await get(base + "/playlists");
  const html = page.text;
  const id = (html.match(/"externalId":"(UC[\w-]{22})"/) || [])[1] || (html.match(/"channelId":"(UC[\w-]{22})"/) || [])[1];
  const title = (html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1];
  const subs = (html.match(/"([\d.,]+[KMB]? subscribers)"/) || [])[1];
  const verified = /BADGE_STYLE_TYPE_VERIFIED|CHECK_CIRCLE_THICK|"verified"/i.test(html.slice(0, 400000));
  console.log("\n=== " + handle + " -> HTTP " + page.status + " " + page.url);
  console.log("title=" + title + " id=" + id + " subs=" + subs + " verified=" + verified);
  const data = initialData(html);
  if (!data) { console.log("  (no ytInitialData)"); return; }
  const seen = new Map();
  walk(data, n => {
    if (n.lockupViewModel && /^(PL|OL|UU)/.test(String(n.lockupViewModel.contentId))) {
      const lv = n.lockupViewModel;
      const t = textOf(lv.metadata?.lockupMetadataViewModel?.title);
      let count = "";
      walk(lv.contentImage, x => { if (x.thumbnailBadgeViewModel?.text) count = x.thumbnailBadgeViewModel.text; });
      seen.set(lv.contentId, t + " [" + count + "]");
    }
    if (n.gridPlaylistRenderer) {
      const g = n.gridPlaylistRenderer;
      seen.set(g.playlistId, textOf(g.title) + " [" + textOf(g.videoCountText) + "]");
    }
  });
  for (const [pid, label] of seen) console.log("  PLAYLIST " + pid + "  " + label);
  if (!seen.size) console.log("  (no playlists parsed)");
}
(async () => {
  const args = process.argv.slice(2);
  for (const h of args.length ? args : DEFAULT) {
    try { await channel(h); } catch (e) { console.log("\n=== " + h + " ERROR " + e.message); }
  }
})();

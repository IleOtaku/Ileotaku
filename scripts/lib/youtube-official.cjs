"use strict";
/**
 * Reads PUBLIC YouTube pages the way a browser does, to verify official uploads before they are
 * listed on ÍléOtaku Screen. Never downloads, copies or proxies any video: it only reads titles,
 * durations, the uploading channel, and whether the owner allows embedding (oEmbed).
 */
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  Cookie: "CONSENT=YES+cb; SOCS=CAI",
};

async function getText(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: HEADERS, redirect: "follow" });
      if (r.status === 429 || r.status >= 500) throw new Error("HTTP " + r.status);
      return { status: r.status, text: await r.text() };
    } catch (e) { last = e; await new Promise((ok) => setTimeout(ok, 1500 * (i + 1))); }
  }
  throw last;
}

function initialData(html) {
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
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
  if (Array.isArray(t.runs)) return t.runs.map((r) => r.text).join("");
  return "";
}

function continuationToken(node) {
  let token = "";
  walk(node, (n) => {
    const t = n.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token ||
      n.continuationItemViewModel?.continuationCommand?.innertubeCommand?.continuationCommand?.token;
    if (!token && t) token = t;
  });
  return token;
}

/** Every video of a public playlist (up to `limit`), in playlist order. */
async function readPlaylist(playlistId, limit = 400) {
  if (!/^PL[A-Za-z0-9_-]{16,40}$/.test(playlistId)) throw new Error("Bad playlist id " + playlistId);
  const page = await getText("https://www.youtube.com/playlist?list=" + playlistId);
  if (page.status !== 200) throw new Error("Playlist " + playlistId + " HTTP " + page.status);
  const data = initialData(page.text);
  if (!data) throw new Error("Playlist " + playlistId + " could not be read");
  const videos = [];
  collectVideos(data, videos);
  // Pages after the first 100 come from YouTube's own web client endpoint, as the page does.
  const key = (page.text.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1];
  const version = (page.text.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/) || [])[1];
  let token = continuationToken(data);
  while (token && key && version && videos.length < limit) {
    const r = await fetch("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false&key=" + encodeURIComponent(key), {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: version, hl: "en" } }, continuation: token }),
    });
    if (!r.ok) break;
    const more = await r.json();
    const before = videos.length;
    collectVideos(more, videos);
    token = continuationToken(more);
    if (videos.length === before) break;
  }
  let title = "";
  walk(data, (n) => {
    if (!title && n.playlistHeaderRenderer) title = textOf(n.playlistHeaderRenderer.title);
    if (!title && n.pageHeaderRenderer) title = String(n.pageHeaderRenderer.pageTitle || "");
  });
  return { playlistId, title, videos: videos.slice(0, limit) };
}

function collectVideos(data, videos) {
  walk(data, (n) => {
    // Current layout: lockupViewModel items.
    const l = n.lockupViewModel;
    if (l && l.contentType === "LOCKUP_CONTENT_TYPE_VIDEO" && /^[A-Za-z0-9_-]{11}$/.test(String(l.contentId))) {
      const json = JSON.stringify(l);
      let badge = "";
      walk(l.contentImage, (x) => {
        const t = x.thumbnailBadgeViewModel?.text;
        if (!badge && typeof t === "string" && /^\d+(:\d{2}){1,2}$/.test(t)) badge = t;
      });
      const seconds = badge ? badge.split(":").reduce((acc, part) => acc * 60 + Number(part), 0) : 0;
      const channel = json.match(/"browseId":"(UC[\w-]{22})"/);
      const name = l.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content;
      videos.push({
        id: l.contentId,
        title: String(l.metadata?.lockupMetadataViewModel?.title?.content || ""),
        seconds,
        playable: true,
        membersOnly: /MEMBERS_ONLY|Members only|Members first|members-only/i.test(json),
        channelId: channel ? channel[1] : "",
        channelName: String(name || ""),
      });
      return;
    }
    // Older layout.
    const v = n.playlistVideoRenderer;
    if (!v || !v.videoId) return;
    const json = JSON.stringify(v);
    videos.push({
      id: v.videoId,
      title: textOf(v.title),
      seconds: Number(v.lengthSeconds || 0),
      playable: v.isPlayable !== false,
      membersOnly: /MEMBERS_ONLY|Members only|members-only/i.test(json),
      channelId: v.shortBylineText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || "",
      channelName: textOf(v.shortBylineText),
    });
  });
}

/** oEmbed answers 200 only for public videos whose owner allows embedding on other sites. */
async function embeddable(videoId) {
  const url = "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + videoId);
  const r = await getText(url);
  if (r.status !== 200) return { ok: false, status: r.status };
  try {
    const j = JSON.parse(r.text);
    return { ok: true, author: String(j.author_name || ""), authorUrl: String(j.author_url || "") };
  } catch { return { ok: false, status: 0 }; }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

module.exports = { readPlaylist, embeddable, mapLimit };

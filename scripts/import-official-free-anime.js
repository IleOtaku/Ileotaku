#!/usr/bin/env node
"use strict";
/**
 * ÍléOtaku Screen: official free anime, donghua and African animation.
 *
 * Every title below is published FREE by its RIGHTSHOLDER (or the rightsholder's licensed
 * distributor) on that company's own YouTube channel. Screen plays each episode through YouTube's
 * official embedded player, so YouTube hosts the stream, serves the owner's ads, and enforces the
 * owner's region and embedding settings. ÍléOtaku never downloads, copies, proxies or monetises
 * these videos, and charges nothing for them.
 *
 * Before anything is listed, each episode is checked live:
 *  - it sits in the configured playlist AND was uploaded by the expected channel id;
 *  - it is not members-only, a trailer/clip/compilation, or outside the episode length range;
 *  - the owner allows embedding (YouTube oEmbed answers 200).
 *
 * Dry run by default (prints what would be listed). Writes need --apply --confirm-official-anime-import.
 * Re-running refreshes: new episodes are added and ones no longer verified are removed.
 */
const { readPlaylist, embeddable, mapLimit } = require("./lib/youtube-official.cjs");

const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-official-anime-import");
if (APPLY && !CONFIRM) throw Error("Official anime catalog writes require explicit confirmation.");
const ONLY = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7);

const CHANNELS = {
  tms: { id: "UCzGf0DdUJVrsbcWL3e_tK1Q", name: "Anime! on TMS Official Channel", company: "TMS Entertainment", url: "https://www.youtube.com/@AnimeonTMSOfficialChannel" },
  yuewen: { id: "UCM5qb75ErC1JMmdgWjN8HJA", name: "Yuewen Animation", company: "Yuewen Group (China Literature)", url: "https://www.youtube.com/@YuewenAnimation" },
  tencent: { id: "UCdpiId0eJGnnIvfhpbJIM1w", name: "Tencent Video-ANIMATION", company: "Tencent Video", url: "https://www.youtube.com/@TencentVideoAnimation" },
  bilibili: { id: "UCQFyMGc6h30NMCd6HCk0ZPA", name: "Made By Bilibili", company: "bilibili", url: "https://www.youtube.com/@MADEBYBILIBILI" },
  youku: { id: "UCcYw1UUwxjIMYfvmdQrcyUA", name: "YOUKU ANIMATION", company: "Youku", url: "https://www.youtube.com/@YoukuAnimation" },
  akili: { id: "UC0TLvo891eEEM6HGC5ON7ug", name: "Akili and Me", company: "Ubongo (Tanzania)", url: "https://www.youtube.com/@AkiliandMe" },
  ubongo: { id: "UCwYh0qBAF8HyKt0KUMp1rNg", name: "Ubongo Kids Kiswahili", company: "Ubongo (Tanzania)", url: "https://www.youtube.com/@UbongoKids" },
};

// Titles that are never an episode, whatever the playlist says.
const NOT_EPISODE = /members?\s*only|trailer|\bPV\b|preview|teaser|highlight|精彩|clip|opening|ending|\bOST\b|music video|pure ver|纯享|合集|full collection|collection|compilation|recap|彩蛋|interlude|#shorts|EP\s*\d+\s*[-–~～]\s*(EP\s*)?\d+/i;
const EP_NUMBER = /\bEP(?:ISODE)?\.?\s*0*(\d{1,4})\b/i;

/**
 * kind: anime | donghua | african. number: regex whose first group is the episode number.
 * name: optional regex whose first group is the episode's own title.
 */
const SERIES = [
  {
    id: "yt-sonic-x", kind: "anime", channel: "tms", title: "Sonic X",
    playlists: ["PLj2Ugc-vxcWEQlpeFnutiOvQ7B1KNuzLU", "PLj2Ugc-vxcWGJbICmPjp8DADICabaURqC", "PLj2Ugc-vxcWGeCxC1zubwBBaUMLYSUJ7j"],
    synopsis: "Sonic, Tails, Knuckles and friends are flung from their world into ours, where they team up with a boy named Chris to stop Dr. Eggman and recover the Chaos Emeralds. All three seasons, English dub.",
    genres: ["Action", "Adventure", "Comedy", "Kids"], contentRating: "all", audioLanguage: "English",
    number: /\bEP\s*0*(\d{1,3})\b/i, name: /\bEP\s*\d{1,3}\s+(.+?)\s*\|/i,
  },
  {
    id: "yt-cardfight-vanguard", kind: "anime", channel: "tms", title: "Cardfight!! Vanguard",
    playlists: ["PLj2Ugc-vxcWGpLKAwRspBc8yOtDjXHyAC"],
    synopsis: "Shy schoolboy Aichi Sendou finds courage in a trading-card game, rising through card-shop battles to tournaments. HD remaster, English dub.",
    genres: ["Action", "Sports", "Kids"], contentRating: "all", audioLanguage: "English",
    number: /\bRide\s*0*(\d{1,3})\b/i, name: /\bRide\s*\d{1,3}\s+(.+?)\s*\|/i,
  },
  {
    id: "yt-remi-sans-famille", kind: "anime", channel: "tms", title: "Rémi sans famille (Nobody's Boy Remi)",
    playlists: ["PLj2Ugc-vxcWH8om283E9VhcN1omecROVW"],
    synopsis: "The 1977 classic: young Rémi is sold to a travelling entertainer and journeys across France with his animal troupe, searching for where he belongs. Full series in French.",
    genres: ["Drama", "Adventure"], contentRating: "all", audioLanguage: "Français",
    number: /Remi\s*-\s*0*(\d{1,3})\s*\./i, name: /Remi\s*-\s*\d{1,3}\s*\.\s*(.+)$/i,
  },
  {
    id: "yt-fox-spirit-matchmaker", kind: "donghua", channel: "yuewen", title: "Fox Spirit Matchmaker",
    playlists: ["PLLAr5GYz8LF7aNgzLYTANksF6SL6y2xkU"],
    synopsis: "Fox spirits who buy back the memories of lovers from past lives, and the penniless exorcist Bai Yuechu who becomes their matchmaker. A landmark donghua romance-fantasy. Multilingual subtitles.",
    genres: ["Romance", "Fantasy", "Comedy", "Supernatural"], contentRating: "13+", audioLanguage: "Mandarin",
  },
  {
    id: "yt-the-outcast", kind: "donghua", channel: "yuewen", title: "The Outcast",
    playlists: ["PLLAr5GYz8LF7_Wi_aASmS_Nz7j2sJ3wdx"],
    synopsis: "College student Zhang Chulan is dragged into the hidden world of 'Outcasts', people with supernatural martial powers, after his grandfather's grave is robbed. Multilingual subtitles.",
    genres: ["Action", "Supernatural", "Comedy"], contentRating: "16+", audioLanguage: "Mandarin",
  },
  {
    id: "yt-way-of-choices", kind: "donghua", channel: "yuewen", title: "Way of Choices",
    playlists: ["PLLAr5GYz8LF4tGA6RE5TdqyR888ZdjnR8"],
    synopsis: "Chen Changsheng, a youth fated to die young, travels to the capital to change his destiny through cultivation, scholarship and an arranged betrothal he means to break. Multilingual subtitles.",
    genres: ["Fantasy", "Adventure", "Drama"], contentRating: "13+", audioLanguage: "Mandarin",
  },
  {
    id: "yt-versatile-mage", kind: "donghua", channel: "yuewen", title: "Versatile Mage",
    playlists: ["PLLAr5GYz8LF43trL8ROI_imW-GxShnvLG"],
    synopsis: "Mo Fan wakes in a parallel world where magic replaced science, and becomes the rare mage who can wield more than one element. Multilingual subtitles.",
    genres: ["Action", "Fantasy", "Supernatural"], contentRating: "13+", audioLanguage: "Mandarin",
  },
  {
    id: "yt-martial-peak", kind: "donghua", channel: "yuewen", title: "Martial Peak",
    playlists: ["PLLAr5GYz8LF4HozML7-KVaT2pbZeKKhJD"],
    synopsis: "Lowly sweeper Yang Kai discovers a mysterious black book and begins the climb toward the peak of martial arts. Multilingual subtitles.",
    genres: ["Action", "Fantasy"], contentRating: "13+", audioLanguage: "Mandarin",
  },

  {
    id: "yt-sword-of-coming-s2", kind: "donghua", channel: "tencent", title: "The Swords (Sword of Coming) Season 2",
    playlists: ["PLxOs22nkVmnKFrW-eedMgl8N8V_dcqOMm"],
    synopsis: "Chen Ping'an leaves his small town to study and travel, testing his sword and his principles in a wider, dangerous world. English subtitles.",
    genres: ["Action", "Fantasy", "Adventure"], contentRating: "13+", audioLanguage: "Mandarin",
  },
  {
    id: "yt-coiling-dragon", kind: "donghua", channel: "tencent", title: "Coiling Dragon",
    playlists: ["PLxOs22nkVmnKASdwBo9k7p2vabxp3fPNm"],
    synopsis: "Linley Baruch, heir of a fallen clan of dragon-blooded warriors, finds an ancient ring holding a master's spirit and sets out to restore his family's name.",
    genres: ["Action", "Fantasy", "Adventure"], contentRating: "13+", audioLanguage: "Mandarin",
  },
  {
    id: "yt-renegade-immortal", kind: "donghua", channel: "tencent", title: "Renegade Immortal",
    playlists: ["PLxOs22nkVmnLTn3fbmCGCLDE1jlET4bfy"],
    synopsis: "Wang Lin, an ordinary youth with little talent, forces his way onto the path of immortal cultivation through sheer will.",
    genres: ["Action", "Fantasy"], contentRating: "16+", audioLanguage: "Mandarin",
  },
  {
    id: "yt-yao-chinese-folktales", kind: "donghua", channel: "bilibili", title: "Yao: Chinese Folktales",
    playlists: ["PLBakWosU0sfjD8mO-13av89_h9yH6UM3s"],
    synopsis: "An anthology of eight standalone stories about yao, the spirits and monsters of Chinese folklore, each by a different director and art style. English dub.",
    genres: ["Folklore", "Fantasy", "Drama"], contentRating: "13+", audioLanguage: "English",
  },
  {
    id: "yt-tales-of-herding-gods", kind: "donghua", channel: "bilibili", title: "Tales of Herding Gods",
    playlists: ["PLBakWosU0sfjzq5MHaM7L_y7RzT6tGfps"],
    synopsis: "Qin Mu, raised by the strange elders of Disabled Elder Village in the haunted Great Ruins, steps into a world of gods and demons.",
    genres: ["Fantasy", "Action", "Adventure"], contentRating: "13+", audioLanguage: "Mandarin",
  },

  {
    id: "yt-akili-and-me", kind: "african", channel: "akili", title: "Akili and Me",
    playlists: ["PLSf41c0hSLO6Fsw7_YrTuHopc9UiG7AJ7"],
    synopsis: "Akili, a curious four-year-old from Tanzania, travels each night to Lala Land with her animal friends to learn letters, numbers, songs and kindness. Made in Africa by Ubongo.",
    genres: ["Kids", "Music"], contentRating: "all", audioLanguage: "English",
    minSeconds: 240, maxSeconds: 2400, number: null,
  },
  {
    id: "yt-ubongo-kids", kind: "african", channel: "ubongo", title: "Ubongo Kids (Kiswahili)",
    playlists: ["PLjSFjqcCS3M8wB2LKc8hkI50RD86YzozU"],
    synopsis: "Kibena and friends solve everyday problems in their village with maths and science. Full Season 6 episodes in Kiswahili from Tanzania's Ubongo.",
    genres: ["Kids", "Comedy"], contentRating: "all", audioLanguage: "Kiswahili",
    minSeconds: 240, maxSeconds: 2400, number: null,
  },
];

const CRUFT = /YUEWEN|YOUKU|Tencent|bilibili|MULTI ?SUB|ENG ?SUB|ENG ?DUB|Animation|Full Episode|Learning Videos|Kipindi Kamili|Wuxia|Fantasy \||Get APP|Official/i;
/** A readable episode name from an upload title, or "" when the title has none worth showing. */
function episodeName(raw, series) {
  if (series.name) { const m = raw.match(series.name); return m ? m[1].trim() : ""; }
  const usable = (seg) => seg && seg.length >= 3 && seg.length <= 90 && !/[぀-ヿ一-鿿]/.test(seg) &&
    !CRUFT.test(seg) && !seg.toLowerCase().includes(series.title.toLowerCase().split(/[(:]/)[0].trim()) && /[A-Za-z]/.test(seg);
  const clean = (s) => s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "").replace(/^["'“”\s:：-]+|["'“”\s:：-]+$/g, "").trim();
  if (series.number === null) return clean(raw.split(/[|｜]/)[0] || "");
  const at = raw.search(/\bEP(?:ISODE)?\.?\s*\d+/i);
  if (at < 0) return "";
  const rest = raw.slice(at).replace(/^EP(?:ISODE)?\.?\s*\d+/i, "");
  for (const seg of rest.split(/[|｜【】《》\[\]]/).map(clean)) if (usable(seg)) return seg;
  return "";
}

const KIND_TAG ={ anime: "Anime", donghua: "Donghua", african: "African animation" };

/** Verified, playable episodes for one series, in episode order. */
async function verify(series) {
  const ch = CHANNELS[series.channel];
  const min = series.minSeconds ?? 540;
  const max = series.maxSeconds ?? 3000;
  const numberRe = series.number === undefined ? EP_NUMBER : series.number;
  const picked = new Map();
  const rejected = { channel: 0, members: 0, notEpisode: 0, length: 0, number: 0, embed: 0 };
  let order = 0;
  for (const pid of series.playlists) {
    const list = await readPlaylist(pid);
    for (const v of list.videos) {
      order++;
      const reject = (why) => { rejected[why]++; if (process.env.DEBUG_REJECTS) console.log("   reject " + why + ": " + v.title.slice(0, 100) + " (" + v.seconds + "s)"); };
      if (v.channelId !== ch.id) { reject("channel"); continue; }
      if (v.membersOnly || !v.playable) { reject("members"); continue; }
      if (NOT_EPISODE.test(v.title)) { reject("notEpisode"); continue; }
      if (!v.seconds || v.seconds < min || v.seconds > max) { reject("length"); continue; }
      let n = order;
      if (numberRe) {
        const m = v.title.match(numberRe);
        if (!m) { reject("number"); continue; }
        n = Number(m[1]);
      }
      if (picked.has(n)) continue; // first upload of an episode wins
      picked.set(n, { n, videoId: v.id, seconds: v.seconds, rawTitle: v.title, name: episodeName(v.title, series), playlistId: pid });
    }
  }
  const sorted = [...picked.values()].sort((a, b) => a.n - b.n);
  const checks = await mapLimit(sorted, 6, (ep) => embeddable(ep.videoId));
  const episodes = [];
  sorted.forEach((ep, i) => {
    const c = checks[i];
    if (!c.ok || (c.author && c.author !== ch.name && !c.authorUrl.toLowerCase().includes(ch.url.split("/").pop().toLowerCase()))) { rejected.embed++; return; }
    episodes.push(ep);
  });
  // Series without episode numbers (kids' compilations) are numbered in playlist order.
  if (!numberRe) episodes.forEach((ep, i) => { ep.n = i + 1; });
  // A numbered series has to start at the beginning: listing only, say, E83-E87 (what a
  // region-limited playlist can look like from the importer's location) would be useless.
  if (numberRe && episodes.length && episodes[0].n !== 1) {
    rejected.noFirstEpisode = episodes.length;
    return { episodes: [], rejected };
  }
  return { episodes, rejected };
}

async function artFor(videoId) {
  const maxres = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
  try {
    const r = await fetch(maxres, { method: "HEAD" });
    if (r.ok) return maxres;
  } catch { /* fall through */ }
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

async function run() {
  const chosen = SERIES.filter((s) => !ONLY || ONLY.split(",").includes(s.id));
  const ids = new Set();
  for (const s of SERIES) {
    if (!/^yt-[a-z0-9-]+$/.test(s.id) || ids.has(s.id) || !CHANNELS[s.channel]) throw Error("Bad series config: " + s.id);
    ids.add(s.id);
  }
  const results = [];
  for (const s of chosen) {
    try {
      const r = await verify(s);
      const art = r.episodes.length ? await artFor(r.episodes[0].videoId) : "";
      results.push({ s, ...r, art });
      console.log(`OFFICIAL ${KIND_TAG[s.kind]} | ${s.title} | ${CHANNELS[s.channel].name} | ${r.episodes.length} playable episodes | rejected ${JSON.stringify(r.rejected)}`);
      for (const ep of r.episodes.slice(0, 3)) console.log(`   E${ep.n} ${ep.videoId} ${Math.round(ep.seconds / 60)}m ${ep.name || ep.rawTitle.slice(0, 70)}`);
    } catch (e) {
      console.log(`FAILED ${s.title}: ${e.message}`);
    }
  }
  if (!APPLY) { console.log("DRY RUN ONLY - no Firestore writes"); return; }

  const { initializeApp, cert } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  let app;
  if (process.argv.includes("--emulator")) {
    // Local testing only: a demo project on the Firestore emulator, never production.
    if (!process.env.FIRESTORE_EMULATOR_HOST) throw Error("--emulator needs FIRESTORE_EMULATOR_HOST.");
    app = initializeApp({ projectId: "demo-ileotaku" });
  } else {
    const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!secret) throw Error("FIREBASE_SERVICE_ACCOUNT is missing.");
    const account = JSON.parse(secret);
    if (account.project_id !== "ileotaku-17a2d") throw Error("Refusing wrong Firebase project.");
    app = initializeApp({ credential: cert(account) });
  }
  try {
    const db = getFirestore(app);
    for (const { s, episodes, art } of results) {
      const ref = db.collection("animationSeries").doc(s.id);
      const existing = await ref.get();
      if (existing.exists && existing.data().reviewedBy !== "official-youtube-curator") {
        console.log("SKIP (id used by something else)", s.id); continue;
      }
      if (!episodes.length) {
        if (existing.exists) { await db.recursiveDelete(ref); console.log("REMOVED (nothing playable any more)", s.id); }
        else console.log("SKIP (nothing playable)", s.id);
        continue;
      }
      const ch = CHANNELS[s.channel];
      const now = new Date().toISOString();
      const playlistUrl = "https://www.youtube.com/playlist?list=" + s.playlists[0];
      await ref.set({
        title: s.title, synopsis: s.synopsis,
        authorId: "", creatorName: ch.company + " · " + ch.name,
        posterUrl: art, bannerUrl: art,
        source: "official_external", status: "approved",
        rightsBasis: "official-link", rightsEvidenceUrl: ch.url,
        license: "Official free stream on the rightsholder's YouTube channel · no ÍléOtaku redistribution",
        licenseUrl: "", attribution: "© " + ch.company + ". Streamed by YouTube from the official " + ch.name + " channel.",
        genres: s.genres, contentRating: s.contentRating, audioLanguage: s.audioLanguage,
        kind: s.kind, officialChannelId: ch.id, officialChannelUrl: ch.url,
        episodeCount: episodes.length, latestEpisodeAt: now,
        updatedAt: now, reviewedBy: "official-youtube-curator", monetizationEnabled: false,
        ...(existing.exists ? {} : { createdAt: now, plays: 0 }),
      }, { merge: true });
      const keep = new Set();
      let batch = db.batch();
      let ops = 0;
      for (const ep of episodes) {
        const docId = "ep-" + String(ep.n).padStart(4, "0");
        keep.add(docId);
        batch.set(ref.collection("episodes").doc(docId), {
          seriesId: s.id, authorId: "", episodeNumber: ep.n,
          title: ep.name || "Episode " + ep.n,
          youtubeId: ep.videoId, durationSeconds: ep.seconds,
          videoUrl: "", posterUrl: "", officialUrl: "https://www.youtube.com/watch?v=" + ep.videoId,
          externalPlaylist: false, status: "approved", coins: 0,
          rightsEvidenceUrl: "https://www.youtube.com/playlist?list=" + ep.playlistId,
          attribution: "Official upload by " + ch.name, createdAt: now,
          reviewedBy: "official-youtube-curator", sourceTitle: ep.rawTitle.slice(0, 300),
        }, { merge: true });
        if (++ops >= 400) { await batch.commit(); batch = db.batch(); ops = 0; }
      }
      if (ops) await batch.commit();
      const old = await ref.collection("episodes").get();
      const stale = old.docs.filter((d) => !keep.has(d.id));
      for (const d of stale) await d.ref.delete();
      console.log(`SYNCED ${s.id}: ${episodes.length} episodes${stale.length ? `, removed ${stale.length} no longer available` : ""} (${playlistUrl})`);
    }
    // Remove curated titles that were dropped from the list above.
    if (!ONLY) {
      const curated = await db.collection("animationSeries").where("reviewedBy", "==", "official-youtube-curator").get();
      for (const d of curated.docs) {
        if (!ids.has(d.id)) { await db.recursiveDelete(d.ref); console.log("REMOVED (no longer curated)", d.id); }
      }
    }
  } finally { await app.delete(); }
}
if (require.main === module) {
  run().catch((err) => { console.error("Official free anime import refused:", err.message); process.exitCode = 1; });
}
module.exports = { SERIES, CHANNELS, NOT_EPISODE, EP_NUMBER, episodeName };

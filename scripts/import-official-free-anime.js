#!/usr/bin/env node
"use strict";
/**
 * Non-mirroring, non-monetized discovery of videos publicly offered by the
 * RIGHTSHOLDER on its own YouTube channel. Each verified public URL links
 * the user directly to YouTube. No YouTube video files or API data are copied,
 * downloaded, proxied, embedded or monetized by ÍléOtaku.
 *
 * Main source: https://tmsanime.com/anime-on-tms-official-channel
 * Dry-run by default. Writes require two explicit confirmation flags.
 */
const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-official-anime-import");
if (APPLY && !CONFIRM) throw Error("Official anime catalog writes require explicit confirmation.");
const RIGHTS_PAGE = "https://tmsanime.com/anime-on-tms-official-channel";
const LIST = [
  {
    id: "official-god-mars-tms", title: "GOD MARS", subtitle: "English Sub · Official full episodes",
    synopsis: "Classic science-fiction and mecha anime. Stream the English-subtitled episodes for free on TMS Entertainment's official YouTube channel.",
    url: "https://www.youtube.com/playlist?list=PLj2Ugc-vxcWGDWFMIlD5i-gz3u2s4tMa-",
  },
  {
    id: "official-tsukumogami-tms", title: "We Rent Tsukumogami", subtitle: "English Sub · Official full episodes",
    synopsis: "A supernatural historical anime about mysterious objects with spirits. Watch TMS Entertainment's official English-subtitled playlist on YouTube.",
    url: "https://www.youtube.com/playlist?list=PLj2Ugc-vxcWHnPJDXLZMmBqVm37XnI06x",
  },
  {
    id: "official-gutsy-frog-tms", title: "The Gutsy Frog", subtitle: "English Sub · Official full episodes",
    synopsis: "Classic Japanese comedy anime. Watch the English-subtitled episodes free on the rightsholder's official YouTube playlist.",
    url: "https://www.youtube.com/playlist?list=PLj2Ugc-vxcWG_zTnv_Bzlo_T9tG2xDmzD",
  },
];
// The earlier Morevna import contains released Episodes 3 and 4.
// The 2012 demo has a separate NonCommercial soundtrack: official link only.
const MOREVNA_DEMO = {
  id: "open-morevna-anime",
  chapterId: "episode-0000",
  officialUrl: "https://morevnaproject.org/anime/demo/",
  source: "https://morevnaproject.org/anime/episodes-anime/",
};

function validate() {
  const used = new Set();
  for (const entry of LIST) {
    const u = new URL(entry.url);
    const playlist = u.searchParams.get("list");
    if (u.origin !== "https://www.youtube.com" || u.pathname !== "/playlist" ||
      !/^PL[A-Za-z0-9_-]{15,}$/.test(String(playlist)) || used.has(playlist) ||
      !/^[a-z0-9-]+$/.test(entry.id)) throw Error("Invalid official playlist URL: " + entry.id);
    used.add(playlist);
  }
  const demo = new URL(MOREVNA_DEMO.officialUrl);
  if (demo.origin !== "https://morevnaproject.org" || demo.pathname !== "/anime/demo/")
    throw Error("Morevna source is not an approved official release.");
}

async function run() {
  validate();
  for (const entry of LIST) {
    console.log("OFFICIAL FREE ANIME", entry.title, entry.url, "VERIFIED_SOURCE", RIGHTS_PAGE);
  }
  console.log("OPEN ANIME DEMO (external only; non-commercial soundtrack):", MOREVNA_DEMO.officialUrl);
  if (!APPLY) { console.log("DRY RUN ONLY - no Firestore writes"); return; }

  const secret = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!secret) throw Error("FIREBASE_SERVICE_ACCOUNT is missing.");
  const account = JSON.parse(secret);
  if (account.project_id !== "ileotaku-17a2d") throw Error("Refusing wrong Firebase project.");
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = initializeApp({ credential: cert(account) });
  try {
    const db = getFirestore(app);
    for (const entry of LIST) {
      const ref = db.collection("animationSeries").doc(entry.id);
      if ((await ref.get()).exists) { console.log("SKIP existing", entry.id); continue; }
      const now = new Date().toISOString();
      const batch = db.batch();
      batch.create(ref, {
        title: entry.title, synopsis: entry.synopsis,
        authorId: "", creatorName: "TMS Entertainment · Anime! on TMS Official Channel",
        posterUrl: "", source: "official_external", status: "approved",
        rightsBasis: "official-link", rightsEvidenceUrl: RIGHTS_PAGE,
        license: "Official external stream · no ÍléOtaku redistribution license",
        licenseUrl: "", attribution: "© Respective rights holders / TMS Entertainment. YouTube hosts and controls the stream.",
        createdAt: now, updatedAt: now, reviewedBy: "official-link-curator",
        monetizationEnabled: false,
      });
      batch.create(ref.collection("episodes").doc("episode-0001"), {
        title: entry.subtitle, seriesId: entry.id, authorId: "",
        episodeNumber: 1, officialUrl: entry.url, videoUrl: "", posterUrl: "",
        externalPlaylist: true, status: "approved", coins: 0,
        rightsEvidenceUrl: RIGHTS_PAGE,
        attribution: "Watch on TMS Entertainment's official YouTube channel",
        createdAt: now, reviewedBy: "official-link-curator",
      });
      await batch.commit();
      console.log("ADDED official external-watch entry:", entry.id);
    }
    const morevna = db.collection("animationSeries").doc(MOREVNA_DEMO.id);
    const parent = await morevna.get();
    if (!parent.exists) {
      console.log("SKIP Morevna demo: import-open-animation must first create the Morevna series.");
    } else {
      const episode = morevna.collection("episodes").doc(MOREVNA_DEMO.chapterId);
      if (!(await episode.get()).exists) {
        await episode.create({
          seriesId: MOREVNA_DEMO.id, authorId: "open-license-library",
          episodeNumber: 0, title: "2012 Demo · watch on creator site",
          videoUrl: "", officialUrl: MOREVNA_DEMO.officialUrl, posterUrl: "",
          status: "approved", coins: 0, externalPlaylist: false,
          rightsEvidenceUrl: MOREVNA_DEMO.officialUrl,
          attribution: "© Morevna Project. Visuals CC BY 3.0; soundtrack CC BY-NC-SA 3.0. Linked externally.",
          createdAt: new Date().toISOString(), reviewedBy: "official-link-curator",
        });
        console.log("ADDED external Morevna demo without rehosting soundtrack");
      } else console.log("SKIP existing Morevna demo");
    }
  } finally { await app.delete(); }
}
run().catch(err => { console.error("Official free anime import refused:", err.message); process.exitCode = 1; });

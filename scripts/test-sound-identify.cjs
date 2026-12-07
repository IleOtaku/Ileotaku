"use strict";
// End-to-end sound identification against the Firestore emulator, with Cloudinary and the
// recognition service replaced by in-memory fakes:
//   1. Ada posts a video with an original beat → it stays "original sound - @ada" and is indexed.
//   2. Bayo posts a video that reuses Ada's beat (trimmed, quieter, talked over) → his video is
//      filed under Ada's sound, his duplicate sound is deleted, Ada's usage goes to 2.
//   3. Chi posts a released song → the sound is renamed to the song with Spotify id and art.
//   4. Dami posts a DIFFERENT part of that song → recognition says same song → joins Chi's sound.
//   5. Eze posts the same part Dami used → matched by fingerprint, no recognition call needed.
//   6. Only the author can run it, and only once.
// Run: firebase emulators:exec --only firestore --project demo-ileotaku "node scripts/test-sound-identify.cjs"
const assert = require("node:assert/strict");
require("./lib/ts-require.cjs");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-ileotaku";
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error("Run under the Firestore emulator (see header).");
  process.exit(1);
}
const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
if (!getApps().length) initializeApp({ projectId: "demo-ileotaku" });
const db = getFirestore();

const fp = require("../lib/audioFingerprint.ts");
const { identifyPostSound, audioUrls } = require("../lib/server/soundIdentify.ts");
const SR = fp.FP_SAMPLE_RATE;

function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
function song(seed, seconds) {
  const r = rng(seed);
  const out = new Float32Array(Math.floor(seconds * SR));
  let t = 0;
  while (t < out.length) {
    const len = Math.floor(SR * (0.15 + r() * 0.35));
    const f = 440 * Math.pow(2, (48 + Math.floor(r() * 36) - 69) / 12);
    const amp = 0.3 + r() * 0.5;
    for (let i = 0; i < len && t + i < out.length; i++) {
      const x = (t + i) / SR;
      const env = Math.min(1, i / 200) * Math.exp(-i / (len * 0.9));
      out[t + i] += amp * env * (Math.sin(2 * Math.PI * f * x) + 0.5 * Math.sin(4 * Math.PI * f * x)) + 0.3 * Math.sin(2 * Math.PI * (f / 4) * x);
      if (i < 60) out[t + i] += (r() - 0.5) * 0.8 * (1 - i / 60);
    }
    t += len;
  }
  return out;
}
const slice = (a, from, to) => a.slice(Math.floor(from * SR), Math.floor(to * SR));
function overVoice(a) {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = 0.35 * a[i] + (Math.floor(i / (SR * 0.2)) % 3 ? 0.3 * Math.sin(2 * Math.PI * 170 * i / SR) : 0);
  return out;
}
function wav(samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return new Uint8Array(buf);
}

const CLOUD = "demo-cloud";
const beat = song(101, 40);
const hit = song(202, 120); // a released song
const media = {}; // publicId → samples
const recogniseCalls = [];
const deps = {
  db,
  cloud: CLOUD,
  async fetchBytes(url) {
    const m = url.match(/\/video\/upload\/([^/]+)\/(.+)\.(wav|mp3)$/);
    assert.ok(m && url.startsWith(`https://res.cloudinary.com/${CLOUD}/`), "only our own Cloudinary: " + url);
    const samples = media[m[2]];
    assert.ok(samples, "unknown media " + m[2]);
    return wav(samples.slice(0, fp.FP_SAMPLE_RATE * 90));
  },
  async recognize(clip) {
    const publicId = clip.url.match(/du_25\/(.+)\.mp3$/)[1];
    recogniseCalls.push(publicId);
    // The fake service knows one released song, from any part of it.
    const q = fp.fingerprint(media[publicId]);
    const s = fp.scoreMatch(q, fp.fingerprint(hit));
    if (!fp.isSameSound(s)) return null;
    return {
      title: "Calm Waters", artist: "Ayo Star", isrc: "NGABC2500001", provider: "audd",
      spotify: { id: "4uLU6hMCjMI75M1A2tKUQC", name: "Calm Waters", artist: "Ayo Star", url: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC", albumArt: "https://i.scdn.co/image/abc" },
    };
  },
  now: () => "2026-12-07T12:00:00.000Z",
};

let n = 0;
async function post(uid, handle, samples) {
  n++;
  const postId = `post-${n}`;
  const soundId = `sound-${n}`;
  const publicId = `feed/videos/${uid}/clip${n}`;
  media[publicId] = samples;
  await db.collection("sounds").doc(soundId).set({
    title: `original sound - @${handle}`, titleLower: `original sound - @${handle}`, uploadedBy: uid, uploaderName: handle, uploaderHandle: handle,
    url: `https://res.cloudinary.com/${CLOUD}/video/upload/f_mp3/${publicId}.mp3`, originalVideoUrl: `https://res.cloudinary.com/${CLOUD}/video/upload/${publicId}.mp4`,
    videoPublicId: publicId, source: "video_upload", postId, usageCount: 1, duration: null, isPublic: true, createdAt: `2026-12-07T10:0${n}:00.000Z`,
  });
  await db.collection("creatorFeed").doc(postId).set({
    uid, handle, displayName: handle, content: `new video #vibes by ${handle}`, hashtags: ["vibes"], videoUrl: `https://res.cloudinary.com/${CLOUD}/video/upload/${publicId}.mp4`,
    soundId, soundTitle: `Sound by @${handle}`, soundSource: "video_upload", isDraft: false, createdAt: "2026-12-07T10:00:00.000Z",
  });
  return { postId, soundId };
}
const get = async (c, id) => (await db.collection(c).doc(id).get()).data();

(async () => {
  // Clean slate.
  for (const c of ["sounds", "creatorFeed", "soundPrints", "soundPrintIndex", "songSounds"]) {
    const snap = await db.collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  assert.throws(() => audioUrls(CLOUD, "../../etc/passwd"), /Unsafe/);
  assert.throws(() => audioUrls("evil.com/x", "a"), /Unsafe/);

  // 1. Ada's original beat.
  const ada = await post("ada", "ada", beat);
  let r = await identifyPostSound(deps, ada.postId, "ada");
  assert.equal(r.action, "original", JSON.stringify(r));
  const adaSound = await get("sounds", ada.soundId);
  assert.equal(adaSound.identify.status, "done");
  assert.equal(adaSound.fingerprinted, true);
  assert.equal(adaSound.recognition.status, "none");
  assert.ok((await get("soundPrints", ada.soundId)).hashes.length > 1000);
  assert.ok(!(await db.collection("soundPrintIndex").get()).empty);

  // 6a. Not the author → refused; second run → skipped.
  await assert.rejects(identifyPostSound(deps, ada.postId, "mallory"), /Only the author/);
  assert.equal((await identifyPostSound(deps, ada.postId, "ada")).reason, "already-identified");

  // 2. Bayo reuses Ada's beat: 15 s from 12 s in, quiet, talked over.
  const bayo = await post("bayo", "bayo", overVoice(slice(beat, 12, 27)));
  r = await identifyPostSound(deps, bayo.postId, "bayo");
  assert.equal(r.action, "attached", JSON.stringify(r));
  assert.equal(r.soundId, ada.soundId);
  const bayoPost = await get("creatorFeed", bayo.postId);
  assert.equal(bayoPost.soundId, ada.soundId, "Bayo's video is filed under Ada's sound");
  assert.equal(bayoPost.soundTitle, "original sound - @ada");
  assert.equal(await get("sounds", bayo.soundId), undefined, "Bayo's duplicate sound is gone");
  assert.equal((await get("sounds", ada.soundId)).usageCount, 2);
  assert.ok(bayoPost.searchTokens.includes("ada"), "searchable by the original creator");

  // 3. Chi posts a released song (0–30 s).
  const chi = await post("chi", "chi", slice(hit, 0, 30));
  r = await identifyPostSound(deps, chi.postId, "chi");
  assert.equal(r.action, "renamed", JSON.stringify(r));
  const chiSound = await get("sounds", chi.soundId);
  assert.equal(chiSound.title, "Calm Waters");
  assert.equal(chiSound.artist, "Ayo Star");
  assert.equal(chiSound.isSong, true);
  assert.equal(chiSound.spotifyTrackId, "4uLU6hMCjMI75M1A2tKUQC");
  assert.equal(chiSound.spotifyUrl, "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC");
  assert.equal(chiSound.albumArt, "https://i.scdn.co/image/abc");
  const chiPost = await get("creatorFeed", chi.postId);
  assert.equal(chiPost.soundTitle, "Calm Waters");
  assert.equal(chiPost.soundArtist, "Ayo Star");
  assert.equal(chiPost.soundSpotifyId, "4uLU6hMCjMI75M1A2tKUQC");
  assert.ok(chiPost.searchTokens.includes("calm") && chiPost.searchTokens.includes("ayo"), "searchable by song and artist");
  assert.equal((await get("songSounds", "spotify:4uLU6hMCjMI75M1A2tKUQC")).soundId, chi.soundId);
  assert.equal((await get("songSounds", "isrc:NGABC2500001")).soundId, chi.soundId);

  // 4. Dami uses the chorus (70–95 s): no fingerprint overlap with Chi's clip, but the same song.
  const dami = await post("dami", "dami", slice(hit, 70, 95));
  r = await identifyPostSound(deps, dami.postId, "dami");
  assert.equal(r.action, "attached", JSON.stringify(r));
  assert.equal(r.reason, "song");
  assert.equal(r.soundId, chi.soundId);
  assert.equal((await get("creatorFeed", dami.postId)).soundTitle, "Calm Waters");
  assert.equal(await get("sounds", dami.soundId), undefined);
  assert.equal((await get("soundPrints", dami.soundId)).soundId, chi.soundId, "the chorus is indexed under the song");

  // 5. Eze uses the chorus too → fingerprint match, no recognition call.
  const before = recogniseCalls.length;
  const eze = await post("eze", "eze", slice(hit, 75, 92));
  r = await identifyPostSound(deps, eze.postId, "eze");
  assert.equal(r.action, "attached", JSON.stringify(r));
  assert.equal(r.reason, "fingerprint");
  assert.equal(r.soundId, chi.soundId);
  assert.equal(recogniseCalls.length, before, "matched from our own library, no paid lookup");
  assert.equal((await get("sounds", chi.soundId)).usageCount, 3);

  // A different original never joins anyone else's sound.
  const fola = await post("fola", "fola", song(303, 30));
  r = await identifyPostSound(deps, fola.postId, "fola");
  assert.equal(r.action, "original");
  assert.equal((await get("creatorFeed", fola.postId)).soundId, fola.soundId);

  // Recognition switched off: originals are still deduplicated by fingerprint.
  const gbenga = await post("gbenga", "gbenga", slice(song(303, 30), 5, 25));
  r = await identifyPostSound({ ...deps, recognize: null }, gbenga.postId, "gbenga");
  assert.equal(r.action, "attached");
  assert.equal(r.soundId, fola.soundId);

  console.log("Sound identification: reused sounds are filed under the original, released songs are renamed from Spotify, and later uses of any part of a song join the same sound.");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

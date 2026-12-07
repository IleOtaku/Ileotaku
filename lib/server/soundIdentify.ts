/**
 * TikTok's sound rule: posting a video whose audio is a sound that already exists does not make
 * you its owner. When a creator posts a video, its audio is fingerprinted and checked against the
 * library; if it's a sound someone posted first, the video is filed under THAT sound and the
 * duplicate "original sound" is removed. If it's a released song, the sound is renamed to the
 * song as Spotify lists it ("Calm Down · Rema"), with a link and cover art, and every later video
 * using that song joins the same sound even when it uses a different part of the track.
 *
 *   1. fingerprint the post's audio (first 90 s, mono 11 kHz WAV cut by Cloudinary);
 *   2. shortlist sounds sharing sampled hashes (soundPrintIndex), confirm with full fingerprints;
 *   3. match → attach to the original sound; otherwise
 *   4. recognise the song (lib/server/songRecognition.ts) → join or create the song's sound;
 *   5. otherwise it's a genuinely original sound: index it so later copies find it.
 *
 * Collections (server only, see firestore.rules):
 *   soundPrints/{printId}        { soundId, hashes: Bytes, seconds, createdAt }
 *   soundPrintIndex/{bucket}     { e: { h<hash>: [printId, …] } }
 *   songSounds/{spotify:ID|isrc:X} { soundId }
 */
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import {
  decodeWav, fingerprint, indexKeys, isSameSound, packFingerprint, scoreMatch, tooQuietToMatch, unpackFingerprint,
  FP_SAMPLE_RATE, type Fingerprint,
} from "@/lib/audioFingerprint";
import { normalizeText, postSearchTokens } from "@/lib/feedSearch";
import type { RecognizedSong, ClipSource } from "./songRecognition";

export const PRINT_SECONDS = 90;
const MAX_WAV_BYTES = 16 * 1024 * 1024;
const SHORTLIST = 5;
const NOISY_HASH = 60; // an index entry this crowded is silence/hum, not a fingerprint

export interface IdentifyDeps {
  db: Firestore;
  cloud: string;
  /** Fetches bytes from our own Cloudinary (WAV for fingerprints, MP3 for recognition). */
  fetchBytes: (url: string, maxBytes: number) => Promise<Uint8Array>;
  /** Song recognition, or null when no service is configured. */
  recognize: ((clip: ClipSource) => Promise<RecognizedSong | null>) | null;
  now?: () => string;
}

export type IdentifyOutcome =
  | { action: "attached"; soundId: string; title: string; artist?: string; reason: "fingerprint" | "song" }
  | { action: "renamed"; soundId: string; title: string; artist: string }
  | { action: "original"; soundId: string; title: string }
  | { action: "skipped"; soundId: string; reason: string };

const SAFE_PUBLIC_ID = /^[A-Za-z0-9_\/-]{1,300}$/;

/** Cloudinary cuts and converts the audio on delivery: the first `seconds`, mono-ready WAV at
 * 11,025 Hz for fingerprints, or an MP3 clip for recognition. Only ever our cloud and a public id
 * we stored, so the server can't be pointed at arbitrary URLs. */
export function audioUrls(cloud: string, publicId: string) {
  if (!/^[a-z0-9_-]{1,80}$/i.test(cloud) || !SAFE_PUBLIC_ID.test(publicId) || publicId.includes(".."))
    throw new Error("Unsafe media id.");
  const base = `https://res.cloudinary.com/${cloud}/video/upload`;
  return {
    wav: `${base}/af_${FP_SAMPLE_RATE},du_${PRINT_SECONDS}/${publicId}.wav`,
    clip: `${base}/so_0,du_25/${publicId}.mp3`,
  };
}

async function loadFingerprint(deps: IdentifyDeps, publicId: string): Promise<Fingerprint> {
  const { wav } = audioUrls(deps.cloud, publicId);
  const { samples, sampleRate } = decodeWav(await deps.fetchBytes(wav, MAX_WAV_BYTES));
  return fingerprint(samples, sampleRate);
}

/** Best confirmed match among indexed sounds, excluding the caller's own new print. */
export async function findMatchingSound(db: Firestore, fp: Fingerprint, excludePrintId: string): Promise<{ soundId: string; printId: string; aligned: number } | null> {
  const keys = indexKeys(fp.hashes);
  const byBucket = new Map<string, string[]>();
  for (const k of keys) byBucket.set(k.bucket, [...(byBucket.get(k.bucket) ?? []), k.key]);
  const refs = Array.from(byBucket.keys()).map((b) => db.collection("soundPrintIndex").doc(b));
  const snaps = refs.length ? await db.getAll(...refs) : [];
  const hits = new Map<string, number>();
  snaps.forEach((snap) => {
    const entries = (snap.data()?.e ?? {}) as Record<string, string[]>;
    for (const key of byBucket.get(snap.id) ?? []) {
      const list = entries[key];
      if (!Array.isArray(list) || list.length > NOISY_HASH) continue;
      for (const printId of new Set(list)) if (printId !== excludePrintId) hits.set(printId, (hits.get(printId) ?? 0) + 1);
    }
  });
  const shortlist = Array.from(hits.entries()).sort((a, b) => b[1] - a[1]).slice(0, SHORTLIST).map(([id]) => id);
  if (!shortlist.length) return null;
  const prints = await db.getAll(...shortlist.map((id) => db.collection("soundPrints").doc(id)));
  let best: { soundId: string; printId: string; aligned: number } | null = null;
  for (const p of prints) {
    const data = p.data();
    if (!data?.hashes || typeof data.soundId !== "string") continue;
    const bytes: Uint8Array = data.hashes instanceof Uint8Array ? data.hashes : new Uint8Array(data.hashes);
    const score = scoreMatch(fp, unpackFingerprint(bytes));
    if (isSameSound(score) && (!best || score.aligned > best.aligned)) best = { soundId: data.soundId, printId: p.id, aligned: score.aligned };
  }
  return best;
}

/** Stores a print and adds its sampled hashes to the shared index. */
async function indexPrint(db: Firestore, printId: string, soundId: string, fp: Fingerprint, now: string) {
  const batch = db.batch();
  batch.set(db.collection("soundPrints").doc(printId), {
    soundId, hashes: Buffer.from(packFingerprint(fp)), seconds: Math.round(fp.seconds), count: fp.hashes.length, createdAt: now,
  });
  const byBucket = new Map<string, Record<string, FieldValue>>();
  for (const k of indexKeys(fp.hashes)) {
    const entry = byBucket.get(k.bucket) ?? {};
    entry[k.key] = FieldValue.arrayUnion(printId);
    byBucket.set(k.bucket, entry);
  }
  for (const [bucket, e] of byBucket) batch.set(db.collection("soundPrintIndex").doc(bucket), { e }, { merge: true });
  await batch.commit();
}

function songKeys(song: RecognizedSong): string[] {
  const keys: string[] = [];
  if (song.spotify?.id) keys.push(`spotify:${song.spotify.id}`);
  if (song.isrc) keys.push(`isrc:${song.isrc.toUpperCase()}`);
  return keys;
}

function songFields(song: RecognizedSong, now: string) {
  const title = song.title.slice(0, 80);
  return {
    title, titleLower: title.toLowerCase(), artist: song.artist.slice(0, 120), artistLower: normalizeText(song.artist).slice(0, 120), isSong: true,
    ...(song.album ? { album: song.album.slice(0, 120) } : {}),
    ...(song.isrc ? { isrc: song.isrc.toUpperCase() } : {}),
    ...(song.spotify ? { spotifyTrackId: song.spotify.id, spotifyUrl: song.spotify.url, ...(song.spotify.albumArt ? { albumArt: song.spotify.albumArt } : {}) } : {}),
    recognition: { status: "matched", provider: song.provider, at: now },
  };
}

/** The sound fields a post carries (denormalised, so the feed needs no per-post sound read). */
function postSoundFields(sound: Record<string, unknown>, soundId: string) {
  return {
    soundId,
    soundUrl: String(sound.url ?? ""),
    soundTitle: String(sound.title ?? ""),
    soundSource: sound.source === "direct_upload" ? "direct_upload" : "video_upload",
    soundArtist: typeof sound.artist === "string" ? sound.artist : FieldValue.delete(),
    soundArt: typeof sound.albumArt === "string" ? sound.albumArt : FieldValue.delete(),
    soundSpotifyId: typeof sound.spotifyTrackId === "string" ? sound.spotifyTrackId : FieldValue.delete(),
  };
}

async function retokenisePost(db: Firestore, postId: string) {
  const ref = db.collection("creatorFeed").doc(postId);
  const p = (await ref.get()).data();
  if (p) await ref.update({ searchTokens: postSearchTokens(p) });
}

/** Moves a post from its fresh duplicate sound onto the original one. */
async function attachPost(db: Firestore, postId: string, dupSoundId: string, targetId: string) {
  await db.runTransaction(async (tx) => {
    const targetRef = db.collection("sounds").doc(targetId);
    const target = await tx.get(targetRef);
    if (!target.exists) throw new Error("Original sound disappeared.");
    tx.update(db.collection("creatorFeed").doc(postId), postSoundFields(target.data()!, targetId));
    tx.update(targetRef, { usageCount: FieldValue.increment(1) });
    if (dupSoundId !== targetId) tx.delete(db.collection("sounds").doc(dupSoundId));
  });
  await retokenisePost(db, postId);
}

/** Claims a sound for identification so a double tap or retry can't run it twice at once. */
async function claim(db: Firestore, soundId: string, now: string): Promise<Record<string, unknown> | null> {
  const ref = db.collection("sounds").doc(soundId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const data = snap.data()!;
    const state = data.identify as { status?: string; at?: string } | undefined;
    if (state?.status === "done") return null;
    if (state?.status === "running" && state.at && Date.now() - Date.parse(state.at) < 5 * 60_000) return null;
    tx.update(ref, { identify: { status: "running", at: now } });
    return data;
  });
}

async function finish(db: Firestore, soundId: string, now: string, extra: Record<string, unknown> = {}) {
  const ref = db.collection("sounds").doc(soundId);
  if ((await ref.get()).exists) await ref.update({ identify: { status: "done", at: now }, ...extra });
}

/** Renames every post using a sound after the sound became a recognised song. */
async function refreshPostsUsing(db: Firestore, soundId: string) {
  const sound = (await db.collection("sounds").doc(soundId).get()).data();
  if (!sound) return;
  const posts = await db.collection("creatorFeed").where("soundId", "==", soundId).limit(200).get();
  for (const p of posts.docs) {
    const fields = postSoundFields(sound, soundId);
    await p.ref.update({ ...fields, searchTokens: postSearchTokens({ ...p.data(), soundTitle: fields.soundTitle, soundArtist: sound.artist }) });
  }
}

/** Tries to name an existing, never-recognised sound (e.g. recognition wasn't configured when it
 * was first posted). Only renames when no other sound already owns that song. */
async function recogniseExisting(deps: IdentifyDeps, soundId: string, publicId: string, now: string) {
  if (!deps.recognize) return;
  const ref = deps.db.collection("sounds").doc(soundId);
  const sound = (await ref.get()).data();
  if (!sound || sound.isSong || (sound.recognition && sound.recognition.status !== "skipped")) return;
  let song: RecognizedSong | null = null;
  try {
    song = await deps.recognize(clipSource(deps, publicId));
  } catch {
    return;
  }
  if (!song) { await ref.update({ recognition: { status: "none", at: now } }); return; }
  const keys = songKeys(song);
  const claimed = await deps.db.runTransaction(async (tx) => {
    const existing = await Promise.all(keys.map((k) => tx.get(deps.db.collection("songSounds").doc(k))));
    if (existing.some((s) => s.exists && s.data()?.soundId !== soundId)) return false;
    keys.forEach((k) => tx.set(deps.db.collection("songSounds").doc(k), { soundId, createdAt: now }));
    tx.update(ref, songFields(song!, now));
    return true;
  });
  if (claimed) await refreshPostsUsing(deps.db, soundId);
}

function clipSource(deps: IdentifyDeps, publicId: string): ClipSource {
  const { clip } = audioUrls(deps.cloud, publicId);
  return { url: clip, bytes: () => deps.fetchBytes(clip, 2 * 1024 * 1024) };
}

/**
 * Identifies the sound of a freshly published video post. Only the post's author may run it, only
 * once, and only on the auto-created "original sound" (a sound picked from the library is
 * already attributed).
 */
export async function identifyPostSound(deps: IdentifyDeps, postId: string, uid: string): Promise<IdentifyOutcome> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date().toISOString()))();
  const post = (await db.collection("creatorFeed").doc(postId).get()).data();
  if (!post || post.uid !== uid) throw Object.assign(new Error("Only the author can identify this post's sound."), { status: 403 });
  const soundId = typeof post.soundId === "string" ? post.soundId : "";
  if (!post.videoUrl || !soundId) return { action: "skipped", soundId, reason: "no-video-sound" };
  const own = await claim(db, soundId, now);
  if (!own) return { action: "skipped", soundId, reason: "already-identified" };
  try {
    if (own.uploadedBy !== uid || own.postId !== postId || own.source !== "video_upload")
      { await finish(db, soundId, now); return { action: "skipped", soundId, reason: "not-an-original-sound" }; }
    const publicId = String(own.videoPublicId ?? "");
    if (!publicId.startsWith(`feed/videos/${uid}/`)) { await finish(db, soundId, now); return { action: "skipped", soundId, reason: "unknown-media" }; }

    const fp = await loadFingerprint(deps, publicId);
    if (tooQuietToMatch(fp)) {
      await finish(db, soundId, now, { recognition: { status: "none", at: now }, fingerprinted: false });
      return { action: "original", soundId, title: String(own.title ?? "") };
    }

    // 2–3. Already in our library? File the video under the original sound.
    const match = await findMatchingSound(db, fp, soundId);
    if (match && match.soundId !== soundId) {
      const target = (await db.collection("sounds").doc(match.soundId).get()).data();
      if (target && target.isPublic !== false) {
        await attachPost(db, postId, soundId, match.soundId);
        const targetPublic = String(target.videoPublicId ?? "");
        if (targetPublic && !target.isSong) await recogniseExisting(deps, match.soundId, targetPublic, now).catch(() => undefined);
        const fresh = (await db.collection("sounds").doc(match.soundId).get()).data() ?? target;
        return { action: "attached", soundId: match.soundId, title: String(fresh.title), ...(fresh.artist ? { artist: String(fresh.artist) } : {}), reason: "fingerprint" };
      }
    }

    // 4. A released song?
    let song: RecognizedSong | null = null;
    let recognition: Record<string, unknown> = { status: deps.recognize ? "none" : "skipped", at: now };
    if (deps.recognize) {
      try {
        song = await deps.recognize(clipSource(deps, publicId));
      } catch (e) {
        recognition = { status: "error", at: now, message: e instanceof Error ? e.message.slice(0, 200) : "error" };
      }
    }
    if (song) {
      const keys = songKeys(song);
      const result = await db.runTransaction(async (tx) => {
        const existing = await Promise.all(keys.map((k) => tx.get(db.collection("songSounds").doc(k))));
        const owner = existing.find((s) => s.exists && typeof s.data()?.soundId === "string")?.data()?.soundId as string | undefined;
        if (owner && owner !== soundId) {
          const ownerSound = await tx.get(db.collection("sounds").doc(owner));
          if (ownerSound.exists) return { joined: owner };
        }
        keys.forEach((k) => tx.set(db.collection("songSounds").doc(k), { soundId, createdAt: now }));
        tx.update(db.collection("sounds").doc(soundId), { ...songFields(song!, now), identify: { status: "done", at: now }, fingerprinted: true });
        return { joined: null as string | null };
      });
      if (result.joined) {
        // Same song, maybe another part of it: index this clip under the song's sound so the next
        // copy matches by fingerprint, without asking the recognition service again.
        await indexPrint(db, soundId, result.joined, fp, now);
        await attachPost(db, postId, soundId, result.joined);
        const s = (await db.collection("sounds").doc(result.joined).get()).data() ?? {};
        return { action: "attached", soundId: result.joined, title: String(s.title ?? song.title), artist: String(s.artist ?? song.artist), reason: "song" };
      }
      await indexPrint(db, soundId, soundId, fp, now);
      const sound = (await db.collection("sounds").doc(soundId).get()).data()!;
      await db.collection("creatorFeed").doc(postId).update(postSoundFields(sound, soundId));
      await retokenisePost(db, postId);
      return { action: "renamed", soundId, title: song.title, artist: song.artist };
    }

    // 5. Genuinely original: remember it so later copies are filed under this creator.
    await indexPrint(db, soundId, soundId, fp, now);
    await finish(db, soundId, now, { recognition, fingerprinted: true });
    return { action: "original", soundId, title: String(own.title ?? "") };
  } catch (error) {
    // Let a later retry run again.
    await db.collection("sounds").doc(soundId).update({ identify: { status: "failed", at: now } }).catch(() => undefined);
    throw error;
  }
}

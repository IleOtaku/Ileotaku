/**
 * "What song is this?" for sounds in creators' videos, through a commercial music-recognition
 * service, since only they hold fingerprints of the world's released music. Two are supported;
 * whichever has keys set is used (ACRCloud first):
 *
 *  - ACRCloud: ACRCLOUD_HOST, ACRCLOUD_ACCESS_KEY, ACRCLOUD_ACCESS_SECRET. We send a short clip;
 *    results carry the ISRC and, when the project enables it, Spotify's track id.
 *  - AudD: AUDD_API_TOKEN. We send a link to a 25-second clip of the video's audio on our
 *    Cloudinary and ask for Spotify metadata (`return=spotify`). First 300 requests are free.
 *
 * With neither configured, recognition is skipped and sounds keep their "original sound" name;
 * matching against our own library (lib/audioFingerprint.ts) works regardless.
 */
import { createHmac } from "node:crypto";
import { findSpotifyTrack, SPOTIFY_TRACK_ID, type SpotifyTrackInfo } from "./spotifyApp";

type Fetch = typeof fetch;

export interface RecognizedSong {
  title: string;
  artist: string;
  album?: string;
  isrc?: string;
  spotify?: SpotifyTrackInfo;
  provider: "acrcloud" | "audd";
}

export function recognitionProvider(): "acrcloud" | "audd" | null {
  if (process.env.ACRCLOUD_HOST && process.env.ACRCLOUD_ACCESS_KEY && process.env.ACRCLOUD_ACCESS_SECRET) return "acrcloud";
  if (process.env.AUDD_API_TOKEN) return "audd";
  return null;
}

export interface ClipSource {
  /** Public HTTPS link to a short MP3 clip (AudD downloads it itself). */
  url: string;
  /** The clip's bytes, for services that take an upload (ACRCloud). */
  bytes: () => Promise<Uint8Array>;
}

const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function viaAudd(clip: ClipSource, fetchImpl: Fetch): Promise<RecognizedSong | null> {
  const body = new URLSearchParams({ api_token: process.env.AUDD_API_TOKEN!, url: clip.url, return: "spotify" });
  const res = await fetchImpl("https://api.audd.io/", { method: "POST", body, cache: "no-store" });
  if (!res.ok) throw new Error(`AudD ${res.status}`);
  const data = (await res.json()) as {
    status?: string;
    error?: { error_message?: string };
    result?: {
      title?: string; artist?: string; album?: string;
      spotify?: { id?: string; name?: string; artists?: { name: string }[]; album?: { images?: { url: string; width?: number }[] }; external_urls?: { spotify?: string }; external_ids?: { isrc?: string } };
    } | null;
  };
  if (data.status !== "success") throw new Error(`AudD: ${data.error?.error_message ?? "error"}`);
  const r = data.result;
  if (!r || !clean(r.title)) return null;
  const sp = r.spotify;
  const spotify: SpotifyTrackInfo | undefined = sp?.id && SPOTIFY_TRACK_ID.test(sp.id)
    ? {
        id: sp.id,
        name: clean(sp.name) || clean(r.title),
        artist: (sp.artists ?? []).map((a) => a.name).join(", ") || clean(r.artist),
        ...(sp.album?.images?.[0]?.url ? { albumArt: (sp.album.images.find((i) => (i.width ?? 0) <= 320 && (i.width ?? 0) >= 200) ?? sp.album.images[0]).url } : {}),
        url: sp.external_urls?.spotify || `https://open.spotify.com/track/${sp.id}`,
        ...(sp.external_ids?.isrc ? { isrc: sp.external_ids.isrc } : {}),
      }
    : undefined;
  return {
    title: clean(r.title), artist: clean(r.artist), ...(clean(r.album) ? { album: clean(r.album) } : {}),
    ...(spotify?.isrc ? { isrc: spotify.isrc } : {}), ...(spotify ? { spotify } : {}), provider: "audd",
  };
}

/** ACRCloud's identify protocol: HMAC-SHA1 over method, path, key, type, version, timestamp. */
export function acrSignature(secret: string, accessKey: string, timestamp: string): string {
  const toSign = ["POST", "/v1/identify", accessKey, "audio", "1", timestamp].join("\n");
  return createHmac("sha1", secret).update(toSign).digest("base64");
}

async function viaAcrCloud(clip: ClipSource, fetchImpl: Fetch): Promise<RecognizedSong | null> {
  const host = process.env.ACRCLOUD_HOST!.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!/^[a-z0-9.-]+\.acrcloud\.com$/i.test(host)) throw new Error("ACRCLOUD_HOST must be your project's *.acrcloud.com host.");
  const key = process.env.ACRCLOUD_ACCESS_KEY!;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const sample = await clip.bytes();
  const form = new FormData();
  form.set("sample", new Blob([sample as BlobPart]), "clip.mp3");
  form.set("sample_bytes", String(sample.length));
  form.set("access_key", key);
  form.set("data_type", "audio");
  form.set("signature_version", "1");
  form.set("signature", acrSignature(process.env.ACRCLOUD_ACCESS_SECRET!, key, timestamp));
  form.set("timestamp", timestamp);
  const res = await fetchImpl(`https://${host}/v1/identify`, { method: "POST", body: form, cache: "no-store" });
  if (!res.ok) throw new Error(`ACRCloud ${res.status}`);
  const data = (await res.json()) as {
    status?: { code?: number; msg?: string };
    metadata?: { music?: Array<{
      title?: string; artists?: { name: string }[]; album?: { name?: string };
      external_ids?: { isrc?: string }; external_metadata?: { spotify?: { track?: { id?: string } } }; score?: number;
    }> };
  };
  if (data.status?.code === 1001) return null; // no result
  if (data.status?.code !== 0) throw new Error(`ACRCloud: ${data.status?.msg ?? "error"}`);
  const m = data.metadata?.music?.[0];
  if (!m || !clean(m.title) || (typeof m.score === "number" && m.score < 70)) return null;
  const spotifyId = m.external_metadata?.spotify?.track?.id;
  return {
    title: clean(m.title), artist: (m.artists ?? []).map((a) => clean(a.name)).filter(Boolean).join(", "),
    ...(clean(m.album?.name) ? { album: clean(m.album?.name) } : {}),
    ...(m.external_ids?.isrc ? { isrc: m.external_ids.isrc } : {}),
    ...(spotifyId && SPOTIFY_TRACK_ID.test(spotifyId) ? { spotify: { id: spotifyId, name: clean(m.title), artist: "", url: `https://open.spotify.com/track/${spotifyId}` } } : {}),
    provider: "acrcloud",
  };
}

/** Recognises the clip, then fills in Spotify's own id, name, artist and cover from Spotify's
 * catalogue (by id, ISRC, or title + artist) so the sound carries the song exactly as Spotify
 * lists it. Null when the clip isn't a released song or no service is configured. */
export async function recognizeSong(clip: ClipSource, fetchImpl: Fetch = fetch): Promise<RecognizedSong | null> {
  const provider = recognitionProvider();
  if (!provider) return null;
  const song = provider === "acrcloud" ? await viaAcrCloud(clip, fetchImpl) : await viaAudd(clip, fetchImpl);
  if (!song) return null;
  if (!song.spotify?.albumArt) {
    const found = await findSpotifyTrack({ id: song.spotify?.id, isrc: song.isrc, title: song.title, artist: song.artist }, fetchImpl);
    if (found) song.spotify = found;
  }
  if (song.spotify) {
    song.title = song.spotify.name || song.title;
    song.artist = song.spotify.artist || song.artist;
    if (!song.isrc && song.spotify.isrc) song.isrc = song.spotify.isrc;
  }
  return song;
}

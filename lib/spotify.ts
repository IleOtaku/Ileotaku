import { deleteDoc, doc, getDoc, setDoc, updateDoc } from "firebase/firestore";
import { logError } from "./errorLogger";
import { auth as firebaseAuth, db } from "./firebase";
import type { SpotifyAuth } from "@/types";

const SPOTIFY_AUTH = "spotifyAuth";
const NOW_PLAYING = "nowPlaying";

/** Scopes for user-approved playback status and player controls. Spotify Premium and
 * an active device are required to modify playback. Existing grants must be reauthorized
 * to add user-modify-playback-state; never silently assume the old grant has it. */
export const SPOTIFY_SCOPES =
  "user-read-currently-playing user-read-playback-state user-read-recently-played user-modify-playback-state user-library-modify user-library-read";

/** Redirects the browser to Spotify's consent screen. `state` carries the signed-in uid through
 * the round trip so the callback page knows whose spotifyAuth doc to write, the same way OAuth
 * `state` is conventionally used for CSRF-binding a callback to the request that started it.
 *
 * The two `process.env.NEXT_PUBLIC_*` reads below are deliberately written as literal static
 * property accesses rather than going through a `requireEnv(name)`-style helper indexing with
 * `process.env[name]` — Next.js inlines `NEXT_PUBLIC_*` vars into the client bundle at build
 * time via a webpack DefinePlugin pass that only rewrites exact `process.env.NEXT_PUBLIC_X`
 * expressions it can see statically; `process.env` itself is never shipped to the browser as a
 * real object, so any dynamic/bracket access to it silently evaluates to undefined at runtime
 * even though the same value works fine server-side (confirmed live: a `process.env[name]`
 * helper here made every "Connect Spotify" click throw "not set" despite .env.local being
 * correct and the dev server freshly restarted). */
export function connectSpotify(uid: string): void {
  const clientId = process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID;
  const redirectUri = process.env.NEXT_PUBLIC_SPOTIFY_REDIRECT_URI;
  if (!clientId || !redirectUri) {
    throw new Error(
      "Spotify isn't configured — add NEXT_PUBLIC_SPOTIFY_CLIENT_ID and NEXT_PUBLIC_SPOTIFY_REDIRECT_URI to .env.local."
    );
  }
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: SPOTIFY_SCOPES,
    state: uid,
  });
  window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
}

/** Removes the OAuth grant and the last-known Now Playing snapshot. Leaves `spotifyConnected`
 * on the profile itself to the caller (SettingsTab flips it false in the same action) rather
 * than reaching into `users/{uid}` from here, since this module otherwise only ever touches its
 * own two subcollections. */
export async function disconnectSpotify(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, "users", uid, SPOTIFY_AUTH, "default"));
    await deleteDoc(doc(db, "users", uid, NOW_PLAYING, "default"));
  } catch (error) {
    await logError(error, { operation: "spotify.disconnectSpotify", uid });
    throw error;
  }
}

function authDocRef(uid: string) {
  return doc(db, "users", uid, SPOTIFY_AUTH, "default");
}

function nowPlayingDocRef(uid: string) {
  return doc(db, "users", uid, NOW_PLAYING, "default");
}

/** Writes a fresh OAuth grant — called by the /auth/spotify/callback page right after the
 * server-side code-for-token exchange. */
export async function saveSpotifyAuth(
  uid: string,
  grant: { accessToken: string; refreshToken: string; expiresIn: number; spotifyUserId: string; spotifyDisplayName?: string }
): Promise<void> {
  const payload: SpotifyAuth = {
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    expiresAt: Date.now() + grant.expiresIn * 1000,
    connectedAt: new Date().toISOString(),
    spotifyUserId: grant.spotifyUserId,
    ...(grant.spotifyDisplayName ? { spotifyDisplayName: grant.spotifyDisplayName } : {}),
  };
  await setDoc(authDocRef(uid), payload);
}

/** Just the display name (falling back to the raw Spotify user id) for the Settings tab's
 * "Connected as ..." line — doesn't go through getSpotifyAuth()'s refresh logic since it only
 * ever needs to display a name, not make an authenticated request with it. */
export async function getSpotifyDisplayName(uid: string): Promise<string | null> {
  try {
    const snap = await getDoc(authDocRef(uid));
    if (!snap.exists()) return null;
    const auth = snap.data() as SpotifyAuth;
    return auth.spotifyDisplayName || auth.spotifyUserId;
  } catch (error) {
    await logError(error, { operation: "spotify.getSpotifyDisplayName", uid });
    return null;
  }
}

/** Reads the stored OAuth grant, transparently refreshing it first if it's within 60s of
 * expiring (or already expired) — every other function in this file goes through this rather
 * than reading `accessToken` off the doc directly, so a caller never has to think about token
 * freshness itself. Returns null if the user has never connected Spotify, or if refreshing
 * fails (e.g. the grant was revoked on Spotify's side) — in the latter case the stale doc is
 * left in place rather than deleted, so a transient refresh failure doesn't silently disconnect
 * the user; disconnectSpotify() is still the only thing that removes the doc. */
export async function getSpotifyAuth(uid: string, { force = false }: { force?: boolean } = {}): Promise<string | null> {
  // Signed out (or switched account) mid-poll: the grant isn't ours to read, and that's not a bug.
  if (firebaseAuth.currentUser?.uid !== uid) return null;
  try {
    const snap = await getDoc(authDocRef(uid));
    if (!snap.exists()) return null;
    const auth = snap.data() as SpotifyAuth;

    if (!force && auth.expiresAt > Date.now() + 60_000) {
      return auth.accessToken;
    }

    const res = await fetch("/api/spotify/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: auth.refreshToken }),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { access_token: string; expires_in: number; refresh_token?: string };

    await updateDoc(authDocRef(uid), {
      accessToken: data.access_token,
      expiresAt: Date.now() + data.expires_in * 1000,
      ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
    });
    return data.access_token;
  } catch (error) {
    if (!isNetworkFailure(error) && firebaseAuth.currentUser?.uid === uid) await logError(error, { operation: "spotify.getSpotifyAuth", uid });
    return null;
  }
}

/** A Spotify Web API failure the poller should wait out rather than report as a bug. */
export class SpotifyRequestError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterMs: number | null = null) {
    super(message);
    this.name = "SpotifyRequestError";
  }
}

/** The browser's "no network" errors ("Failed to fetch", Safari's "Load failed", Firefox's NetworkError). */
export function isNetworkFailure(error: unknown): boolean {
  return error instanceof Error && error.name === "TypeError" && /failed to fetch|load failed|networkerror|network request failed/i.test(error.message);
}

/** Rate limits, Spotify outages, dropped connections, expired grants and accounts Spotify won't
 * serve (403: not on the app's user list, or a missing scope): expected, retried later, never logged. */
export function isExpectedSpotifyFailure(error: unknown): boolean {
  if (isNetworkFailure(error)) return true;
  if (error instanceof SpotifyRequestError) return [0, 401, 403, 429].includes(error.status) || error.status >= 500;
  return error instanceof Error && error.message === "Spotify connection expired or unavailable.";
}

function retryAfter(res: Response): number | null {
  const seconds = Number(res.headers.get("Retry-After"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) * 1000 : null;
}

/** GET a Spotify endpoint for the signed-in owner. A 401 means the stored token went stale early
 * (revoked or rotated elsewhere): refresh once and retry before giving up. */
async function spotifyGet(uid: string, url: string, label: string): Promise<Response> {
  let token = await getSpotifyAuth(uid);
  if (!token) throw new Error("Spotify connection expired or unavailable.");
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    } catch (error) {
      if (isNetworkFailure(error)) throw new SpotifyRequestError(`${label}: network`, 0);
      throw error;
    }
    if (res.status === 401 && attempt === 0) {
      token = await getSpotifyAuth(uid, { force: true });
      if (!token) throw new Error("Spotify connection expired or unavailable.");
      continue;
    }
    if (res.ok || res.status === 204) return res;
    throw new SpotifyRequestError(`${label}: ${res.status}`, res.status, res.status === 429 ? retryAfter(res) ?? 60_000 : null);
  }
}

export interface CurrentlyPlayingTrack {
  trackName: string;
  artistName: string;
  albumArt: string;
  trackUrl: string;
  previewUrl: string | null;
  progressMs: number;
  durationMs: number;
  isPlaying: boolean;
}

interface SpotifyCurrentlyPlayingResponse {
  is_playing: boolean;
  progress_ms: number | null;
  // Spotify has stopped sending preview_url for most tracks, and podcast episodes carry no
  // artists/album at all, so every field here is treated as possibly missing.
  item: {
    name?: string;
    artists?: { name: string }[];
    album?: { images?: { url: string }[] };
    show?: { name?: string; images?: { url: string }[] };
    images?: { url: string }[];
    duration_ms?: number;
    preview_url?: string | null;
    external_urls?: { spotify?: string };
  } | null;
}

/** GET /v1/me/player/currently-playing. Spotify's own contract here is unusual: 204 No Content
 * (not a JSON body) means "nothing playing right now", and a 200 can still carry `item: null`
 * for the same reason (e.g. a private-session/podcast edge case) — both are treated as null. */
export async function getCurrentlyPlaying(uid: string): Promise<CurrentlyPlayingTrack | null> {
  try {
    const res = await spotifyGet(uid, "https://api.spotify.com/v1/me/player/currently-playing", "Spotify playback request failed");
    if (res.status === 204) return null;

    const data = (await res.json()) as SpotifyCurrentlyPlayingResponse;
    if (!data.item) return null;

    const item = data.item;
    // Firestore rejects undefined, so every value falls back to a concrete one.
    return {
      trackName: item.name ?? "",
      artistName: item.artists?.map((a) => a.name).join(", ") || item.show?.name || "",
      albumArt: item.album?.images?.[0]?.url ?? item.images?.[0]?.url ?? item.show?.images?.[0]?.url ?? "",
      trackUrl: item.external_urls?.spotify ?? "",
      previewUrl: item.preview_url ?? null,
      progressMs: data.progress_ms ?? 0,
      durationMs: item.duration_ms ?? 0,
      isPlaying: !!data.is_playing,
    };
  } catch (error) {
    if (!isExpectedSpotifyFailure(error)) await logError(error, { operation: "spotify.getCurrentlyPlaying", uid });
    throw error;
  }
}

export interface RecentlyPlayedTrack {
  trackName: string;
  artistName: string;
  albumArt: string;
  trackUrl: string;
  playedAt: string;
}

interface SpotifyRecentlyPlayedResponse {
  items: {
    track?: {
      name?: string;
      artists?: { name: string }[];
      album?: { images?: { url: string }[] };
      external_urls?: { spotify?: string };
    };
    played_at?: string;
  }[];
}

export async function getRecentlyPlayed(uid: string): Promise<RecentlyPlayedTrack | null> {
  try {
    const res = await spotifyGet(uid, "https://api.spotify.com/v1/me/player/recently-played?limit=1", "Spotify recent-track request failed");
    if (res.status === 204) return null;

    const data = (await res.json()) as SpotifyRecentlyPlayedResponse;
    const last = data.items?.[0];
    if (!last?.track) return null;

    return {
      trackName: last.track.name ?? "",
      artistName: last.track.artists?.map((a) => a.name).join(", ") ?? "",
      albumArt: last.track.album?.images?.[0]?.url ?? "",
      trackUrl: last.track.external_urls?.spotify ?? "",
      playedAt: last.played_at ?? new Date().toISOString(),
    };
  } catch (error) {
    if (!isExpectedSpotifyFailure(error)) await logError(error, { operation: "spotify.getRecentlyPlayed", uid });
    throw error;
  }
}

export interface SpotifySearchTrack {
  id: string;
  name: string;
  artist: string;
  albumArt?: string;
  duration: number;
  previewUrl: string | null;
}

/** Searches tracks using `uid`'s own OAuth token via /api/spotify/search — same route
 * SoundPicker's non-connected fallback uses, just with an Authorization header attached so the
 * route forwards the user's token instead of falling back to app-level Client Credentials. */
export async function searchTracks(uid: string, query: string): Promise<SpotifySearchTrack[]> {
  const token = await getSpotifyAuth(uid);
  if (!token) return [];

  try {
    const res = await fetch(`/api/spotify/search?q=${encodeURIComponent(query)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { tracks?: SpotifySearchTrack[] };
    return data.tracks ?? [];
  } catch (error) {
    await logError(error, { operation: "spotify.searchTracks", uid });
    return [];
  }
}

/** Single-track preview lookup — used when a caller only has a trackId (e.g. from a deep link)
 * rather than a full search result already carrying `previewUrl`. */
export async function getTrackPreview(trackId: string, uid: string): Promise<string | null> {
  const token = await getSpotifyAuth(uid);
  if (!token) return null;

  try {
    const res = await fetch(`https://api.spotify.com/v1/tracks/${encodeURIComponent(trackId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { preview_url?: string | null };
    return data.preview_url ?? null;
  } catch (error) {
    await logError(error, { operation: "spotify.getTrackPreview", uid, trackId });
    return null;
  }
}

export type SaveTrackResult = "saved" | "not-connected" | "reconnect" | "error";

/** "Add to Spotify": saves a track to the listener's Liked Songs through /api/spotify/library.
 * "not-connected" and "reconnect" (an older grant without the library scope) mean the caller
 * should offer Connect Spotify, or open the track in Spotify where they can add it themselves. */
export async function saveTrackToSpotify(uid: string, trackId: string): Promise<SaveTrackResult> {
  const token = await getSpotifyAuth(uid);
  if (!token) return "not-connected";
  try {
    const res = await fetch(`/api/spotify/library?trackId=${encodeURIComponent(trackId)}`, {
      method: "PUT", headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    });
    if (res.ok) return "saved";
    if (res.status === 401 || res.status === 403) return "reconnect";
    return "error";
  } catch (error) {
    await logError(error, { operation: "spotify.saveTrackToSpotify", uid, trackId });
    return "error";
  }
}

/** Whether the listener already has this track in their Spotify library (false when unknown). */
export async function isTrackSavedOnSpotify(uid: string, trackId: string): Promise<boolean> {
  const token = await getSpotifyAuth(uid);
  if (!token) return false;
  try {
    const res = await fetch(`/api/spotify/library?trackId=${encodeURIComponent(trackId)}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    });
    return res.ok && ((await res.json()) as { saved?: boolean }).saved === true;
  } catch {
    return false;
  }
}

export function spotifyTrackUrl(trackId: string): string {
  return `https://open.spotify.com/track/${encodeURIComponent(trackId)}`;
}

/** Exposed only so lib/nowPlaying.ts writes to the exact same doc this module reads/refreshes
 * from — every other caller should go through the functions above instead. */
export { nowPlayingDocRef as _nowPlayingDocRef };

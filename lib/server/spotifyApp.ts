/**
 * The app's own Spotify access (Client Credentials): catalogue lookups that need no user, such as
 * finding the Spotify track for a song we recognised. Server only: it uses SPOTIFY_CLIENT_SECRET.
 *
 * Spotify's February 2026 Development Mode rules cap search at 10 results and remove batch
 * lookups; everything here asks for one track at a time and stays inside those limits.
 */

type Fetch = typeof fetch;
let cached: { token: string; expiresAt: number } | null = null;

export function spotifyAppConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);
}

export async function spotifyAppToken(fetchImpl: Fetch = fetch): Promise<string | null> {
  if (cached && cached.expiresAt > Date.now()) return cached.token;
  const id = process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID;
  const secret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!id || !secret) return null;
  const res = await fetchImpl("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: data.access_token, expiresAt: Date.now() + (data.expires_in - 60) * 1000 };
  return cached.token;
}

export interface SpotifyTrackInfo {
  id: string;
  name: string;
  artist: string;
  albumArt?: string;
  url: string;
  isrc?: string;
}

interface ApiTrack {
  id: string;
  name: string;
  artists?: { name: string }[];
  album?: { images?: { url: string; width?: number }[] };
  external_urls?: { spotify?: string };
  external_ids?: { isrc?: string };
}

export function trackInfo(t: ApiTrack): SpotifyTrackInfo {
  const images = t.album?.images ?? [];
  // A mid-size cover (≈300px) when Spotify offers several; the first is the largest.
  const art = images.find((i) => (i.width ?? 0) <= 320 && (i.width ?? 0) >= 200) ?? images[0];
  return {
    id: t.id,
    name: t.name,
    artist: (t.artists ?? []).map((a) => a.name).join(", "),
    ...(art?.url ? { albumArt: art.url } : {}),
    url: t.external_urls?.spotify || `https://open.spotify.com/track/${t.id}`,
    ...(t.external_ids?.isrc ? { isrc: t.external_ids.isrc } : {}),
  };
}

export const SPOTIFY_TRACK_ID = /^[A-Za-z0-9]{22}$/;

/** One track by id, or by ISRC, or by title + artist: the first that answers. */
export async function findSpotifyTrack(
  hint: { id?: string; isrc?: string; title?: string; artist?: string },
  fetchImpl: Fetch = fetch,
): Promise<SpotifyTrackInfo | null> {
  const token = await spotifyAppToken(fetchImpl);
  if (!token) return null;
  const get = async (path: string) => {
    const res = await fetchImpl(`https://api.spotify.com/v1/${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    return res.ok ? res.json() : null;
  };
  try {
    if (hint.id && SPOTIFY_TRACK_ID.test(hint.id)) {
      const t = (await get(`tracks/${hint.id}`)) as ApiTrack | null;
      if (t?.id) return trackInfo(t);
    }
    const queries: string[] = [];
    if (hint.isrc && /^[A-Z0-9]{12}$/i.test(hint.isrc)) queries.push(`isrc:${hint.isrc.toUpperCase()}`);
    if (hint.title) queries.push(`track:"${hint.title.replace(/"/g, "")}"${hint.artist ? ` artist:"${hint.artist.split(/,|&| feat\.? /i)[0].replace(/"/g, "").trim()}"` : ""}`);
    for (const q of queries) {
      const data = (await get(`search?type=track&limit=1&q=${encodeURIComponent(q)}`)) as { tracks?: { items?: ApiTrack[] } } | null;
      const t = data?.tracks?.items?.[0];
      if (t?.id) return trackInfo(t);
    }
  } catch {
    // Spotify being down only means no Spotify link this time.
  }
  return null;
}

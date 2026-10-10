import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noCache = { "Cache-Control": "private, no-store" };
const UID_PATTERN = /^[a-zA-Z0-9_-]{1,150}$/;

interface SavedSpotifyAuth {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
}
interface SpotifyTrack {
  name?: string;
  artists?: { name?: string }[];
  album?: { images?: { url?: string }[] };
  external_urls?: { spotify?: string };
  preview_url?: string | null;
  duration_ms?: number;
}
interface SpotifyPlayback {
  is_playing?: boolean;
  progress_ms?: number | null;
  item?: SpotifyTrack | null;
}
interface SpotifyRecent {
  items?: { track?: SpotifyTrack; played_at?: string }[];
}

/** Fetch a target's public Now Playing snapshot on demand for profile visitors.
 * Firebase ID tokens identify the viewer; Spotify credentials never leave the server.
 * A transactional, target-wide 12s throttle bounds refresh/API cost even with many viewers. */
export async function POST(request: Request) {
  return handle(async () => {
    await authenticate(request);
    const payload = await request.json().catch(() => ({})) as Record<string, unknown>;
    const uid = typeof payload.uid === "string" ? payload.uid : "";
    if (!UID_PATTERN.test(uid)) throw new HttpError(400, "Invalid profile.");

    const db = adminDb();
    const profile = await db.collection("users").doc(uid).get();
    if (!profile.exists || profile.data()?.spotifyConnected !== true || profile.data()?.showNowPlaying === false)
      throw new HttpError(404, "Listening activity is not available.");

    const authRef = db.collection("users").doc(uid).collection("spotifyAuth").doc("default");
    const authSnap = await authRef.get();
    if (!authSnap.exists) throw new HttpError(404, "Spotify is not connected.");

    const throttle = db.collection("spotifyPlaybackPolls").doc(uid);
    const now = Date.now();
    const shouldPoll = await db.runTransaction(async tx => {
      const previous = await tx.get(throttle);
      if (now - Number(previous.data()?.lastAttemptAt ?? 0) < 12_000) return false;
      tx.set(throttle, { lastAttemptAt: now }, { merge: true });
      return true;
    });
    if (!shouldPoll) return Response.json({ updated: false }, { headers: noCache });

    const credentials = authSnap.data() as SavedSpotifyAuth;
    let token = credentials.accessToken;
    if (!token || !credentials.expiresAt || credentials.expiresAt < Date.now() + 45_000) {
      const clientId = process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID;
      const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
      if (!clientId || !clientSecret || !credentials.refreshToken)
        throw new HttpError(503, "Spotify authorization needs attention.");
      const refreshed = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64"),
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: credentials.refreshToken,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (!refreshed.ok) throw new HttpError(503, "Spotify authorization needs attention.");
      const tokens = await refreshed.json() as { access_token: string; expires_in: number; refresh_token?: string };
      token = tokens.access_token;
      await authRef.update({
        accessToken: token,
        expiresAt: Date.now() + tokens.expires_in * 1000,
        ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
      });
    }

    const spotify = async (url: string) => {
      const response = await fetch(url, {
        headers: { Authorization: "Bearer " + token },
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (response.status === 204) return null;
      if (!response.ok) throw new HttpError(503, "Spotify playback is temporarily unavailable.");
      return response.json();
    };

    const live = await spotify("https://api.spotify.com/v1/me/player/currently-playing") as SpotifyPlayback | null;
    const track = live?.item;
    const syncedAtMs = Date.now();
    const snapshot = track?.name ? {
      isPlaying: live?.is_playing === true,
      trackName: track.name,
      artistName: (track.artists ?? []).map(a => a.name ?? "").filter(Boolean).join(", "),
      albumArt: track.album?.images?.[0]?.url ?? "",
      trackUrl: track.external_urls?.spotify ?? "",
      previewUrl: track.preview_url ?? null,
      progressMs: live?.progress_ms ?? 0,
      durationMs: track.duration_ms ?? 0,
      syncedAtMs,
      updatedAt: FieldValue.serverTimestamp(),
    } : await (async () => {
      const recently = await spotify("https://api.spotify.com/v1/me/player/recently-played?limit=1") as SpotifyRecent | null;
      const last = recently?.items?.[0];
      return {
        isPlaying: false,
        syncedAtMs,
        ...(last?.track?.name ? {
          lastTrackName: last.track.name,
          lastArtistName: (last.track.artists ?? []).map(a => a.name ?? "").filter(Boolean).join(", "),
          lastAlbumArt: last.track.album?.images?.[0]?.url ?? "",
          lastTrackUrl: last.track.external_urls?.spotify ?? "",
          lastPlayedAt: last.played_at ?? "",
        } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      };
    })();

    // Re-check visibility to avoid publishing a response after an opt-out during the API call.
    const latestProfile = await db.collection("users").doc(uid).get();
    if (latestProfile.data()?.showNowPlaying === false || latestProfile.data()?.spotifyConnected !== true)
      return Response.json({ updated: false }, { headers: noCache });

    await db.collection("users").doc(uid).collection("nowPlaying").doc("default").set(snapshot);
    return Response.json({ updated: true }, { headers: noCache });
  });
}

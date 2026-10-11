import "server-only";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };
const SPOTIFY_ORIGIN = "https://api.spotify.com/v1/me/player";

async function ownerToken(uid: string): Promise<string> {
  const ref = adminDb().collection("users").doc(uid).collection("spotifyAuth").doc("default");
  const snap = await ref.get();
  const grant = snap.data();
  if (!snap.exists || typeof grant?.accessToken !== "string")
    throw new HttpError(403, "Connect your Spotify account first.");
  if (Number(grant.expiresAt ?? 0) > Date.now() + 45_000) return grant.accessToken;
  if (typeof grant.refreshToken !== "string") throw new HttpError(403, "Reconnect Spotify to control music.");
  const clientId = process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID;
  const secret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !secret) throw new HttpError(503, "Spotify is not configured.");
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(clientId + ":" + secret).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: grant.refreshToken }),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new HttpError(503, "Your Spotify session needs reconnecting.");
  const refreshed = await res.json() as { access_token: string; expires_in: number; refresh_token?: string };
  await ref.update({
    accessToken: refreshed.access_token,
    expiresAt: Date.now() + refreshed.expires_in * 1000,
    ...(refreshed.refresh_token ? { refreshToken: refreshed.refresh_token } : {}),
  });
  return refreshed.access_token;
}

function spotifyError(status: number): HttpError {
  if (status === 401) return new HttpError(401, "Reconnect Spotify to continue.");
  if (status === 403) return new HttpError(403, "Playback control requires Spotify Premium and a new Spotify permission. Reconnect in Profile Settings.");
  if (status === 404) return new HttpError(404, "Start music on an active Spotify device first.");
  if (status === 429) return new HttpError(429, "Spotify is busy. Wait and retry.");
  return new HttpError(502, "Spotify didn't accept the request.");
}

type SpotifyTrack = {
  name?: string;
  artists?: { name?: string }[];
  album?: { images?: { url?: string }[] };
  external_urls?: { spotify?: string };
};

export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.spotifyConnected !== true) throw new HttpError(403, "Connect Spotify first.");
    const token = await ownerToken(caller.uid);
    const res = await fetch(SPOTIFY_ORIGIN + "/queue", {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store", signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw spotifyError(res.status);
    const data = await res.json() as { queue?: SpotifyTrack[] };
    const upcoming = (data.queue ?? []).slice(0, 4).map(item => ({
      name: item.name ?? "Unknown track",
      artist: (item.artists ?? []).map(a => a.name ?? "").filter(Boolean).join(", "),
      cover: item.album?.images?.[0]?.url ?? "",
      url: item.external_urls?.spotify ?? "",
    }));
    return Response.json({ upcoming }, { headers: noStore });
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.spotifyConnected !== true) throw new HttpError(403, "Connect Spotify first.");
    const body = await request.json().catch(() => ({})) as { action?: string };
    const operations: Record<string, { method: "PUT" | "POST"; path: string }> = {
      pause: { method: "PUT", path: "/pause" },
      resume: { method: "PUT", path: "/play" },
      next: { method: "POST", path: "/next" },
      previous: { method: "POST", path: "/previous" },
    };
    const op = body.action && operations[body.action];
    if (!op) throw new HttpError(400, "Invalid playback action.");

    // Prevent excessive API controls without affecting the user's own Spotify account data.
    const ref = adminDb().collection("spotifyControlRequests").doc(caller.uid);
    const now = Date.now();
    const allowed = await adminDb().runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (now - Number(snap.data()?.lastAt ?? 0) < 950) return false;
      tx.set(ref, { lastAt: now }, { merge: true });
      return true;
    });
    if (!allowed) throw new HttpError(429, "Wait a moment before sending another command.");

    const token = await ownerToken(caller.uid);
    const res = await fetch(SPOTIFY_ORIGIN + op.path, {
      method: op.method,
      headers: { Authorization: "Bearer " + token },
      cache: "no-store", signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw spotifyError(res.status);
    return Response.json({ success: true }, { headers: noStore });
  });
}

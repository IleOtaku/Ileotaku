import { NextResponse, type NextRequest } from "next/server";

/**
 * "Add to Spotify": saves a track to the signed-in listener's Spotify library (Liked Songs) with
 * THEIR OAuth token (sent as `Authorization: Bearer`, like /api/spotify/search), or checks whether
 * it is already saved.
 *
 * Spotify's February 2026 Web API changes replaced the per-type `PUT /me/tracks` with one
 * `PUT /me/library?uris=spotify:track:…` (scope user-library-modify) and
 * `GET /me/library/contains?uris=…` (user-library-read). Apps still on the older behaviour answer
 * 404/405 to the new path, so we fall back to `/me/tracks` there.
 *
 *   PUT ?trackId=…  → { saved: true }
 *   GET ?trackId=…  → { saved: boolean }
 *   401/403 with { reconnect: true } when the grant predates the library scopes.
 */
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const TRACK = /^[A-Za-z0-9]{22}$/;

function args(request: NextRequest) {
  const trackId = request.nextUrl.searchParams.get("trackId") ?? "";
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  return { trackId, token };
}

function refused(status: number) {
  return NextResponse.json(
    { saved: false, reconnect: true, message: "Reconnect Spotify to let ÍléOtaku save songs to your library." },
    { status: status === 401 ? 401 : 403, headers: noStore },
  );
}

async function spotify(path: string, method: string, token: string) {
  return fetch(`https://api.spotify.com/v1/${path}`, { method, headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
}

export async function PUT(request: NextRequest) {
  const { trackId, token } = args(request);
  if (!TRACK.test(trackId)) return NextResponse.json({ message: "Unknown track." }, { status: 400, headers: noStore });
  if (!token) return NextResponse.json({ saved: false, connect: true, message: "Connect Spotify first." }, { status: 401, headers: noStore });
  try {
    let res = await spotify(`me/library?uris=${encodeURIComponent(`spotify:track:${trackId}`)}`, "PUT", token);
    if (res.status === 404 || res.status === 405) res = await spotify(`me/tracks?ids=${trackId}`, "PUT", token);
    if (res.status === 401 || res.status === 403) return refused(res.status);
    if (!res.ok) return NextResponse.json({ saved: false, message: `Spotify said no (${res.status}).` }, { status: 502, headers: noStore });
    return NextResponse.json({ saved: true }, { headers: noStore });
  } catch {
    return NextResponse.json({ saved: false, message: "Couldn't reach Spotify." }, { status: 502, headers: noStore });
  }
}

export async function GET(request: NextRequest) {
  const { trackId, token } = args(request);
  if (!TRACK.test(trackId)) return NextResponse.json({ message: "Unknown track." }, { status: 400, headers: noStore });
  if (!token) return NextResponse.json({ saved: false }, { headers: noStore });
  try {
    const uri = encodeURIComponent(`spotify:track:${trackId}`);
    let res = await spotify(`me/library/contains?uris=${uri}`, "GET", token);
    if (res.status === 404 || res.status === 405) res = await spotify(`me/tracks/contains?ids=${trackId}`, "GET", token);
    if (!res.ok) return NextResponse.json({ saved: false }, { headers: noStore });
    const data = (await res.json()) as unknown;
    return NextResponse.json({ saved: Array.isArray(data) && data[0] === true }, { headers: noStore });
  } catch {
    return NextResponse.json({ saved: false }, { headers: noStore });
  }
}

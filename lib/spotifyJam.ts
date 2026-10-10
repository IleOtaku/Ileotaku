/** Only URLs copied from a Spotify Jam invitation can be advertised on profiles.
 * Spotify does not expose a public Web API for creating a Jam. It may have ended
 * since the link was saved, so joining is always handled by Spotify itself. */
export function normalizeSpotifyJamInvite(input: string): string | null {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if (host === "spotify.link") return url.toString();
    if ((host === "open.spotify.com" || host === "spotify.com" || host === "www.spotify.com")
      && /^\/(socialsession|jam)\//i.test(url.pathname)) return url.toString();
    return null;
  } catch {
    return null;
  }
}

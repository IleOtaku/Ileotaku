/** Where to send someone after they sign in or sign up. `next` must be a same-site path: a full
 * URL, a protocol-relative "//host" or a backslash trick would turn the login page into an open
 * redirect, so anything else falls back to the reader home. Auth pages never loop back to
 * themselves. */
export function safeNextPath(raw: string | null | undefined, fallback = "/reader"): string {
  if (!raw || raw.length > 512) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return fallback;
  if (/[\u0000-\u001f]/.test(raw)) return fallback;
  if (/^\/auth(\/|\?|$)/.test(raw)) return fallback;
  return raw;
}

/** The `next` path from the current page's query string (client only). */
export function nextPathFromLocation(fallback = "/reader"): string {
  if (typeof window === "undefined") return fallback;
  return safeNextPath(new URLSearchParams(window.location.search).get("next"), fallback);
}

/** Link to the login page that comes back to `path` afterwards. */
export function loginHref(path: string): string {
  return `/auth/login?next=${encodeURIComponent(path)}`;
}

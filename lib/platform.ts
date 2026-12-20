/**
 * Which devices get the Android app instead of the installable web app. Pure and client-safe:
 * app/manifest.ts reads the request's user agent, components/layout/GetAppPrompt.tsx the browser's.
 */
export function isAndroidUserAgent(ua: string | null | undefined): boolean {
  return typeof ua === "string" && /\bAndroid\b/i.test(ua);
}

/**
 * Where the get-the-app card goes: "none" where it would sit on controls people are using (the
 * reader, an open chat, a playing episode, sign-in, admin), "top" for a few seconds on the
 * full-screen feed (shared post links land there), "bottom" everywhere else.
 */
export function promptPlacement(pathname: string | null | undefined): "none" | "top" | "bottom" {
  const p = pathname ?? "/";
  if (p === "/download-app" || p.startsWith("/reader") || /^\/story\/[^/]+\/read/.test(p) || /^\/messages\/.+/.test(p)
    || /^\/animation\/(?!browse|my-list)[^/]+/.test(p) || p.startsWith("/admin") || p.startsWith("/auth")) return "none";
  if (p.startsWith("/feed") || p === "/messages") return "top";
  return "bottom";
}

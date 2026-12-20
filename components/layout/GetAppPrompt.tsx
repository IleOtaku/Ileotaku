"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { isAndroidUserAgent, promptPlacement } from "@/lib/platform";

const SESSION_KEY = "ileotaku-get-app-dismissed";

/**
 * Android visitors on the website are always pointed to the Android app: a card at the bottom of
 * the screen on every visit. Closing it hides it until the next visit, not for good. People still
 * using an installed web app from before get a version that says so. It stays off the pages where
 * it would cover controls (the reader, an open chat, a playing episode); on the full-screen feed it
 * shows at the top for a few seconds instead.
 */
export default function GetAppPrompt() {
  const pathname = usePathname();
  const [state, setState] = useState<"hidden" | "browser" | "installed">("hidden");
  const [topSeen, setTopSeen] = useState(false);
  const placement = promptPlacement(pathname);

  useEffect(() => {
    if (!isAndroidUserAgent(navigator.userAgent)) return;
    try {
      if (sessionStorage.getItem(SESSION_KEY)) return;
    } catch { /* private mode: show it */ }
    const installed = window.matchMedia?.("(display-mode: standalone)").matches || window.matchMedia?.("(display-mode: minimal-ui)").matches;
    // After the first paint, so the server-rendered page and the first client render match.
    const t = setTimeout(() => setState(installed ? "installed" : "browser"), 1200);
    return () => clearTimeout(t);
  }, []);

  // On the feed it gets out of the way by itself after a few seconds, once per visit.
  useEffect(() => {
    if (state === "hidden" || placement !== "top" || topSeen) return;
    const t = setTimeout(() => setTopSeen(true), 7000);
    return () => clearTimeout(t);
  }, [state, placement, topSeen]);

  if (state === "hidden" || placement === "none" || (placement === "top" && topSeen)) return null;

  function dismiss() {
    setState("hidden");
    try { sessionStorage.setItem(SESSION_KEY, "1"); } catch { /* fine */ }
  }

  return (
    <div
      className={`fixed inset-x-0 z-[91] flex justify-center px-3 ${placement === "top" ? "top-0" : "bottom-0"}`}
      style={placement === "top" ? { paddingTop: "max(0.75rem, env(safe-area-inset-top))" } : { paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      <div role="dialog" aria-label="Get the Android app" className="flex w-full max-w-md items-center gap-3 rounded-2xl border border-gold/30 bg-bg2 p-3 shadow-[0_12px_40px_rgba(0,0,0,0.6)]">
        <Image src="/icons/icon-96.png" alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="font-syne text-sm font-semibold text-text">
            {state === "installed" ? "Switch to the app" : "Get the ÍléOtaku app"}
          </p>
          <p className="mt-0.5 font-noto text-xs leading-snug text-muted">
            {state === "installed"
              ? "This web app isn't updated on Android anymore."
              : "Calls, quick replies and faster reading. Free."}
          </p>
        </div>
        <a href="/api/app/download" className="btn-primary shrink-0 px-3 py-2 text-xs">Get app</a>
        <button type="button" onClick={dismiss} aria-label="Not now" className="-mr-1 shrink-0 rounded-full p-1.5 text-muted hover:text-text">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

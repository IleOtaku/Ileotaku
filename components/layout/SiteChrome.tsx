"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { ensureMonthlyChallenge } from "@/lib/challenges";
import { subscribeToUnreadDMCount } from "@/lib/dms";
import { markAllAsRead, updateAppBadge } from "@/lib/notifications";
import Footer from "./Footer";
import Navbar from "./Navbar";
import dynamic from "next/dynamic";
const WelcomeTour = dynamic(() => import("./WelcomeTour"), { ssr: false });

/**
 * Renders the Navbar/Footer around every page except the immersive routes below, which
 * provide their own full-height chrome instead of the standard site layout:
 * - /auth/*        — the split-screen AuthLayout shell
 * - /reader*       — the full-height manga reader, which needs the whole viewport and its own
 *                    back/nav controls rather than the global navbar + footer squeezed around it
 * - /story/*\/read/* — the prose READER specifically, same reasoning (its own sticky header +
 *                    reading-theme background, which a global navbar bar would visually clash
 *                    with). /story/[workId] itself is the details/landing page (mirrors
 *                    /manga/[id]) and keeps the normal site chrome.
 * - /messages      — beta feedback: "The fact that the dm section is in one big card is
 *                    tiring... make the whole page the dm thing." A DM thread needs the full
 *                    viewport height to feel like iMessage/Telegram instead of a bordered box
 *                    squeezed under the site navbar; it draws its own compact top bar (with its
 *                    own back-to-home link) instead.
 * - /animation     — ÍléOtaku Screen, the animation section, is its own world with its own top
 *                    bar, footer and phone tab bar (app/animation/layout.tsx → ScreenShell)
 * - /banned        — the full-page ban notice, which shouldn't offer normal site navigation away
 *                    from itself
 */
export default function SiteChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, profile } = useAuth();

  // Beta feedback: "PWA app icon notification dot." Lives here (not just in Navbar) because
  // Navbar itself is unmounted on the immersive routes below — /messages most of all, which is
  // exactly where an unread count is most likely to be actively changing — so this needs its own
  // subscription to keep the badge current no matter which route is showing.
  useEffect(() => {
    if (!user) {
      updateAppBadge(0);
      return;
    }
    return subscribeToUnreadDMCount(user.uid, (count) => updateAppBadge(count));
  }, [user]);

  // Beta feedback: "Clear notifications when app opens" — reopening the app (foregrounding the
  // tab/PWA, including via a push notification's own tap-to-open) marks every notification read
  // and clears the PWA badge immediately, instead of waiting for the user to open the bell.
  useEffect(() => {
    if (!user) return;
    function onVisible() {
      if (document.visibilityState !== "visible" || !user) return;
      markAllAsRead(user.uid).catch(() => {});
      updateAppBadge(0).catch(() => {});
    }
    onVisible();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [user]);

  // Missing Features sprint, Part 7: auto-creates this month's reading challenge the first time
  // it's needed — a no-op every time after that (ensureMonthlyChallenge checks existence first).
  // Waits for `profile` rather than firing on `user` alone: the Platinum flag decides the target,
  // and on the first pass after sign-in the profile hasn't loaded yet. ensureMonthlyChallenge
  // upgrades an already-created challenge too, so a stale free target still gets corrected.
  useEffect(() => {
    if (!user || !profile) return;
    ensureMonthlyChallenge(user.uid, profile.isPlatinum === true);
  }, [user, profile]);

  const isImmersiveRoute =
    pathname?.startsWith("/auth") ||
    pathname?.startsWith("/reader") ||
    /^\/story\/[^/]+\/read(\/|$)/.test(pathname ?? "") ||
    pathname?.startsWith("/banned") ||
    pathname?.startsWith("/feed") ||
    pathname?.startsWith("/messages") ||
    pathname === "/animation" || pathname?.startsWith("/animation/") ||
    false;

  return (
    <>
      {isImmersiveRoute ? children : <>
      <Navbar />
      <div className="min-h-screen">{children}</div>
      <Footer />
      </>}
      <WelcomeTour />
    </>
  );
}

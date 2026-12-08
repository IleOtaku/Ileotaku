"use client";

import MembershipBadge from "@/components/oba/MembershipBadge";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  Coins,
  Crown,
  Download,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import MobileNavSearch from "@/components/layout/MobileNavSearch";
import NavSearch from "@/components/layout/NavSearch";
import NotificationBell from "@/components/layout/NotificationBell";
import { Avatar } from "@/components/ui/Avatar";
import { useAuth } from "@/hooks/useAuth";
import { logout } from "@/lib/auth";
import { subscribeToUnreadDMCount } from "@/lib/dms";
import { getCoinBalances } from "@/lib/coinBalances";
import { logoTap } from "@/lib/secrets";
import { SeasonLights, SeasonLogoMark } from "@/components/season/Season";

// Missing Features sprint, Part 17 — `key` maps to messages/{en,fr}.json's `nav.*`; see NAV_LINKS
// usage below for the useTranslations("nav") lookup.
const NAV_LINKS = [
  { key: "browse", href: "/reader" },
  { key: "explore", href: "/explore" },
  { key: "feed", href: "/feed" },
  { key: "animation", href: "/animation" },
  { key: "pricing", href: "/pricing" },
  { key: "creators", href: "/creator" },
] as const;

/** Sticky site navbar with desktop links, an auth-aware user menu, and a slide-down mobile menu. */
export default function Navbar() {
  const { user, profile } = useAuth();
  const t = useTranslations("nav");
  const [mobilePanel, setMobilePanel] = useState<"menu" | "search" | null>(null);
  const mobileOpen = mobilePanel === "menu";
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [unreadDMs, setUnreadDMs] = useState(0);
  // Beta feedback: "Navbar breathing dot for new messages... When user opens the dropdown, the dot
  // pulses once then stops until new messages arrive." The dot itself stays visible the whole time
  // unreadDMs > 0 — only the looping animation stops once they've seen the dropdown, and resumes
  // the moment unreadDMs ticks UP again (a genuinely new message, not just this same batch).
  const [dotSettled, setDotSettled] = useState(false);
  const prevUnreadRef = useRef(0);

  useEffect(() => {
    if (!user) {
      setUnreadDMs(0);
      return;
    }
    return subscribeToUnreadDMCount(user.uid, setUnreadDMs);
  }, [user]);

  useEffect(() => {
    if (unreadDMs > prevUnreadRef.current) setDotSettled(false);
    prevUnreadRef.current = unreadDMs;
  }, [unreadDMs]);

  useEffect(() => {
    if (dropdownOpen && unreadDMs > 0) setDotSettled(true);
  }, [dropdownOpen, unreadDMs]);

  const isPlatinum = profile?.isPlatinum === true;
  const coinBalances = getCoinBalances(profile);
  const isAdmin = profile?.isAdmin === true;
  const canModerate = profile?.isCreator === true || isAdmin;
  // profile.photoURL (Firestore, via this same Zustand store) rather than user.photoURL
  // (Firebase Auth) — see ProfileClient.tsx's handleAvatarChange for why: an avatar upload
  // optimistically updates profile.photoURL immediately, so this always reflects it without
  // waiting on the slower Firebase Auth round-trip.
  const avatarURL = profile?.photoURL ?? user?.photoURL ?? undefined;

  async function handleLogout() {
    setDropdownOpen(false);
    setMobilePanel(null);
    await logout();
  }

  return (
    <header className="sticky top-0 z-50 border-b border-bg4 bg-bg/90 backdrop-blur">
      <div className="kente-bar" />
      <nav data-tour="discover" className="mx-auto flex max-w-screen-2xl items-center justify-between px-4 py-3 sm:px-6">
        <Link href="/" onClick={() => logoTap()} className="flex shrink-0 items-center gap-2 whitespace-nowrap font-cinzel text-lg font-bold text-gold sm:text-xl">
          <span className="relative inline-flex">
            <Image
              src="/icons/icon-32.png"
              alt="ÍléOtaku"
              width={28}
              height={28}
              className="h-6 w-6 rounded-md md:h-7 md:w-7"
            />
            <SeasonLogoMark />
          </span>
          Ílé<span className="text-clay">Otaku</span>
        </Link>

        {/* Beta feedback bug: "Browse is too close to the logo" on desktop — the outer nav's
            justify-between only distributes LEFTOVER space between every pair of flex children,
            so this gap shrank to almost nothing whenever NavSearch/the auth cluster took up more
            room. A fixed 2xl:ml-6 guarantees real breathing room next to the logo regardless of
            how much space is left over to distribute elsewhere.
            Beta feedback UI/UX: "Navbar should be a dropdown menu on mobile and tablet
            configurations" — this row of links, the coins/notifications/Go-Platinum cluster, and
            the search bar were all cramped into one line starting at md (768px), which is still
            tablet width. The full navigation switches at 1536px so the app download,
            account actions and search retain room. Smaller screens use the compact menu. */}
        <div className="hidden items-center gap-4 2xl:ml-6 2xl:flex">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="font-syne text-sm text-text/80 transition-colors hover:text-gold"
            >
              {t(link.key)}
            </Link>
          ))}
        </div>

        <NavSearch />

        <div className="hidden items-center gap-3 2xl:flex">
          <Link href="/download-app" className="btn-ghost whitespace-nowrap px-2 text-xs">
            <Download className="h-4 w-4" /> Download app
          </Link>
          {/* Wallet buckets are displayed separately. Creator dashboards expose Purchased Coins only. */}
          {user && (
            <Link
              href="/profile"
              aria-label="Open coin wallet"
              className="flex items-center gap-1.5 rounded-xl border border-muted2 bg-bg3 px-3 py-1.5 font-syne text-xs text-gold2 transition-colors hover:border-gold"
            >
              <Coins className="h-3.5 w-3.5" /> {coinBalances.purchased.toLocaleString()}
              <span className="sr-only"> coins</span>
            </Link>
          )}
          <NotificationBell />
          {/* Sprint 9e (13c): this was previously unconditional — found live, a genuine bug, not
              the "already hidden, just verify" the request assumed. Platinum members should see
              no subscription upsells anywhere on the platform (their own badge in the user menu
              below is the only remaining mention of their tier). */}
          {!isPlatinum ? (
            <Link href="/pricing" className="btn-plat whitespace-nowrap">
              <Crown className="h-4 w-4" />
              Go Platinum
            </Link>
          ) : user ? (
            <Link href="/members" className="btn-ghost whitespace-nowrap text-sm" aria-label="Members hub">
              <Crown className="h-4 w-4 text-gold" />
              Members
            </Link>
          ) : null}

          {user ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setDropdownOpen((o) => !o)}
                className="flex items-center gap-2 rounded-full border border-muted2 bg-bg3 py-1.5 pl-1.5 pr-3 transition-colors hover:border-gold"
              >
                <div className="relative">
                  <Avatar
                    storyInteraction="none"
                    uid={user.uid}
                    photoURL={avatarURL}
                    displayName={profile?.displayName ?? user.displayName ?? user.email ?? "U"}
                    size={32}
                  />
                  {unreadDMs > 0 && (
                    <span
                      aria-label="Unread messages"
                      className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-bg bg-plat animate-breathe"
                      style={dotSettled ? { animationIterationCount: 1 } : undefined}
                    />
                  )}
                </div>
                {/* Beta feedback bug: "the profile preview/dropdown on navbar shows my previous
                    display name" — user.displayName is Firebase Auth's copy, which only updates on
                    an explicit updateProfile() call and never after an Edit Profile save (that only
                    writes Firestore). profile.displayName (subscribeToUserProfile, live) is the one
                    that's actually current. */}
                <span className="max-w-[8rem] truncate font-syne text-sm text-text">{profile?.displayName ?? user.displayName ?? "Reader"}</span>
                <MembershipBadge profile={profile} />
                <ChevronDown className="h-4 w-4 text-muted" />
              </button>

              <AnimatePresence>
                {dropdownOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    className="glass menu-solid absolute right-0 mt-2 w-56 overflow-hidden rounded-xl p-1.5"
                  >
                    <Link
                      href="/profile"
                      onClick={() => setDropdownOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-3 py-2 font-noto text-sm text-text hover:bg-bg4"
                    >
                      <UserIcon className="h-4 w-4" /> Profile
                    </Link>
                    <Link
                      href="/messages"
                      onClick={() => setDropdownOpen(false)}
                      className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 font-noto text-sm text-text hover:bg-bg4"
                    >
                      <span className="flex items-center gap-2">
                        <Mail className="h-4 w-4" /> Messages
                      </span>
                      {unreadDMs > 0 && (
                        <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-clay px-1 font-syne text-[10px] font-bold text-ivory">
                          {unreadDMs > 9 ? "9+" : unreadDMs}
                        </span>
                      )}
                    </Link>
                    {canModerate && (
                      <Link
                        href="/creator"
                        onClick={() => setDropdownOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 font-noto text-sm text-text hover:bg-bg4"
                      >
                        <LayoutDashboard className="h-4 w-4" /> Creator Studio
                      </Link>
                    )}
                    {isAdmin && (
                      <Link
                        href="/admin"
                        onClick={() => setDropdownOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 font-noto text-sm text-text hover:bg-bg4"
                      >
                        <ShieldCheck className="h-4 w-4" /> Admin
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left font-noto text-sm text-clay2 hover:bg-bg4"
                    >
                      <LogOut className="h-4 w-4" /> Sign out
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link href="/auth/login" className="btn-ghost whitespace-nowrap">
                Sign In
              </Link>
              <Link href="/auth/signup" className="btn-primary whitespace-nowrap">
                Join Free
              </Link>
            </div>
          )}
        </div>

        <div className="relative flex items-center gap-1 2xl:hidden">
          <Link href="/download-app" aria-label="Download app" className="btn-ghost whitespace-nowrap px-2 text-xs">
            <Download className="h-4 w-4" /><span className="hidden sm:inline">App</span>
          </Link>
          <MobileNavSearch
            open={mobilePanel === "search"}
            onOpen={() => setMobilePanel("search")}
            onClose={() => setMobilePanel(null)}
          />
          {user && <NotificationBell />}
          <button
            type="button"
            onClick={() => setMobilePanel((p) => (p === "menu" ? null : "menu"))}
            className="flex h-9 w-9 items-center justify-center text-text"
            aria-label="Toggle menu"
          >
            {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>

          {/* Beta feedback UI/UX: was a full-width band that pushed the whole page down; now an
              actual anchored dropdown under the hamburger button, matching the desktop
              avatar menu's own pattern, with a max-height + scroll so it never runs off-screen
              on short viewports. */}
          <AnimatePresence>
            {mobileOpen && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="glass menu-solid absolute right-0 top-full z-50 mt-2 max-h-[min(80dvh,650px)] w-[min(18rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-xl p-1.5 2xl:hidden"
              >
                <div className="flex flex-col gap-1">
                  <Link href="/download-app" onClick={() => setMobilePanel(null)} className="flex items-center gap-2 rounded-lg px-3 py-2 font-syne text-sm text-gold hover:bg-bg4">
                    <Download className="h-4 w-4" /> Download app
                  </Link>
                  {NAV_LINKS.map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      onClick={() => setMobilePanel(null)}
                      className="rounded-lg px-3 py-2 font-syne text-sm text-text hover:bg-bg4"
                    >
                      {t(link.key)}
                    </Link>
                  ))}

                  {!isPlatinum && (
                    <Link
                      href="/pricing"
                      onClick={() => setMobilePanel(null)}
                      className="btn-plat mt-2 justify-center"
                    >
                      <Crown className="h-4 w-4" /> Go Platinum
                    </Link>
                  )}
                  {isPlatinum && user && (
                    <Link href="/members" onClick={() => setMobilePanel(null)} className="flex items-center gap-2 rounded-lg px-3 py-2 font-syne text-sm text-gold hover:bg-bg4">
                      <Crown className="h-4 w-4" /> Members hub
                    </Link>
                  )}
                  <Link href="/packs" onClick={() => setMobilePanel(null)} className="flex items-center gap-2 rounded-lg px-3 py-2 font-syne text-sm text-text hover:bg-bg4">
                    <Sparkles className="h-4 w-4 text-gold" /> Flair packs
                  </Link>

                  {user ? (
                    <>
                      <Link
                        href="/profile"
                        onClick={() => setMobilePanel(null)}
                        className="rounded-lg px-3 py-2 font-syne text-sm text-text hover:bg-bg4"
                      >
                        Profile
                      </Link>
                      <Link
                        href="/messages"
                        onClick={() => setMobilePanel(null)}
                        className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 font-syne text-sm text-text hover:bg-bg4"
                      >
                        Messages
                        {unreadDMs > 0 && (
                          <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-clay px-1 font-syne text-[10px] font-bold text-ivory">
                            {unreadDMs > 9 ? "9+" : unreadDMs}
                          </span>
                        )}
                      </Link>
                      {canModerate && (
                        <Link
                          href="/creator"
                          onClick={() => setMobilePanel(null)}
                          className="rounded-lg px-3 py-2 font-syne text-sm text-text hover:bg-bg4"
                        >
                          Creator Studio
                        </Link>
                      )}
                      {isAdmin && (
                        <Link
                          href="/admin"
                          onClick={() => setMobilePanel(null)}
                          className="rounded-lg px-3 py-2 font-syne text-sm text-text hover:bg-bg4"
                        >
                          Admin
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="rounded-lg px-3 py-2 text-left font-syne text-sm text-clay2 hover:bg-bg4"
                      >
                        Sign out
                      </button>
                    </>
                  ) : (
                    <div className="mt-2 flex flex-col gap-2">
                      <Link
                        href="/auth/login"
                        onClick={() => setMobilePanel(null)}
                        className="btn-ghost justify-center"
                      >
                        Sign In
                      </Link>
                      <Link
                        href="/auth/signup"
                        onClick={() => setMobilePanel(null)}
                        className="btn-primary justify-center"
                      >
                        Join Free
                      </Link>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </nav>
      <SeasonLights />
    </header>
  );
}


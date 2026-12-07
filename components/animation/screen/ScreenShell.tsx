"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BookmarkCheck, Compass, Home, Search, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { Avatar } from "@/components/ui/Avatar";

const LINKS = [
  { href: "/animation", label: "Home", icon: Home },
  { href: "/animation/browse", label: "Browse", icon: Compass },
  { href: "/animation/my-list", label: "My List", icon: BookmarkCheck },
];

/**
 * ÍléOtaku Screen: the animation section's own world — its own top bar, its own footer and a
 * bottom tab bar on phones. The watch page hides all of it for the player.
 */
export default function ScreenShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/animation";
  const watching = /^\/animation\/[^/]+\/watch\//.test(pathname);
  const [solid, setSolid] = useState(false);

  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (watching) return <div className="screen-world min-h-screen bg-black">{children}</div>;

  return (
    <div className="screen-world min-h-screen bg-[#0b0a09] pb-16 text-text md:pb-0">
      <ScreenNav solid={solid} pathname={pathname} />
      <main>{children}</main>
      <footer className="mt-16 border-t border-white/5 px-4 py-10 sm:px-8">
        <div className="mx-auto flex max-w-screen-2xl flex-col gap-4 font-noto text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <span className="font-cinzel text-base font-bold text-gold">Ílé<span className="text-clay">Otaku</span></span>
            <span className="rounded bg-gold/15 px-1.5 py-0.5 font-syne text-[10px] font-bold tracking-[.2em] text-gold">SCREEN</span>
          </div>
          <p className="max-w-xl">Original animation by independent creators, open films and official free anime. Every title is rights-checked before it appears here.</p>
          <div className="flex gap-4">
            <Link href="/creator" className="hover:text-gold">Publish your animation</Link>
            <Link href="/help" className="hover:text-gold">Help</Link>
            <Link href="/" className="hover:text-gold">ÍléOtaku home</Link>
          </div>
        </div>
      </footer>
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t border-white/10 bg-[#0b0a09]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" aria-label="Screen">
        {LINKS.map(({ href, label, icon: Icon }) => {
          const active = href === "/animation" ? pathname === href : pathname.startsWith(href);
          return (
            <Link key={href} href={href} className={`flex flex-col items-center gap-0.5 py-2 font-noto text-[11px] ${active ? "text-gold" : "text-muted"}`}>
              <Icon className="h-5 w-5" />{label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function ScreenNav({ solid, pathname }: { solid: boolean; pathname: string }) {
  const { user, profile } = useAuth();
  const router = useRouter();
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (searching) input.current?.focus(); }, [searching]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const term = q.trim();
    router.push(term ? `/animation/browse?q=${encodeURIComponent(term)}` : "/animation/browse");
    setSearching(false);
  }

  return (
    <header className={`fixed inset-x-0 top-0 z-50 transition-colors duration-300 ${solid ? "bg-[#0b0a09]/95 shadow-[0_1px_0_rgba(255,255,255,.06)] backdrop-blur" : "bg-gradient-to-b from-black/80 to-transparent"}`}>
      <div className="mx-auto flex h-14 max-w-screen-2xl items-center gap-4 px-4 sm:h-16 sm:px-8">
        <Link href="/animation" className="flex shrink-0 items-center gap-2" aria-label="ÍléOtaku Screen home">
          <Image src="/icons/icon-32.png" alt="" width={28} height={28} className="h-7 w-7 rounded-md" />
          <span className="hidden font-cinzel text-lg font-bold text-gold sm:inline">Ílé<span className="text-clay">Otaku</span></span>
          <span className="rounded bg-gold px-1.5 py-0.5 font-syne text-[10px] font-extrabold tracking-[.2em] text-bg">SCREEN</span>
        </Link>
        <nav className="hidden items-center gap-1 md:flex" aria-label="Screen">
          {LINKS.map(({ href, label }) => {
            const active = href === "/animation" ? pathname === href : pathname.startsWith(href);
            return (
              <Link key={href} href={href} className={`rounded-md px-3 py-2 font-syne text-sm font-semibold transition ${active ? "text-white" : "text-white/60 hover:text-white"}`}>
                {label}
                {active && <span className="mx-auto mt-0.5 block h-0.5 w-5 rounded-full bg-gold" />}
              </Link>
            );
          })}
        </nav>
        <span className="flex-1" />
        {searching ? (
          <form onSubmit={submit} className="flex flex-1 items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 ring-1 ring-white/15 sm:max-w-sm">
            <Search className="h-4 w-4 shrink-0 text-white/60" />
            <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles, creators, genres" aria-label="Search animation"
              className="min-w-0 flex-1 bg-transparent font-noto text-sm text-white outline-none placeholder:text-white/40" onKeyDown={(e) => { if (e.key === "Escape") setSearching(false); }} />
            <button type="button" aria-label="Close search" onClick={() => setSearching(false)}><X className="h-4 w-4 text-white/60" /></button>
          </form>
        ) : (
          <button type="button" aria-label="Search animation" onClick={() => setSearching(true)} className="rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white">
            <Search className="h-5 w-5" />
          </button>
        )}
        <Link href="/" className="hidden rounded-full px-3 py-1.5 font-noto text-xs text-white/70 ring-1 ring-white/15 hover:bg-white/10 hover:text-white lg:inline">
          ← ÍléOtaku
        </Link>
        {user ? (
          <Link href="/profile" aria-label="Your profile" className="shrink-0">
            <Avatar uid={user.uid} photoURL={profile?.photoURL} displayName={profile?.displayName} size={32} storyInteraction="none" />
          </Link>
        ) : (
          <Link href={`/auth/login?next=${encodeURIComponent(pathname)}`} className="shrink-0 rounded-full bg-gold px-4 py-1.5 font-syne text-sm font-bold text-bg hover:bg-gold2">Sign in</Link>
        )}
      </div>
    </header>
  );
}

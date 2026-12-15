"use client";

import { useEffect, useMemo, useSyncExternalStore, type CSSProperties } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Snowflake, Sparkles } from "lucide-react";
import { activeSeason, seasonDaysLeft, type Season } from "@/lib/seasons";
import toast from "react-hot-toast";

/**
 * The app's seasonal dress (lib/seasons.ts). Everything here switches itself on and off by date:
 * Christmas 2026 appears now and is gone at midnight on 6 January 2027, with no deploy.
 */

const SNOW_KEY = "season-snow-off";
const GREETED_KEY = "season-greeted";

function subscribeClock(onChange: () => void) {
  const t = setInterval(onChange, 60_000);
  return () => clearInterval(t);
}
/** Season ids are stable strings, so the snapshot compares cleanly. */
function seasonId() {
  return activeSeason()?.id ?? "";
}

/** The season on right now (re-checked every minute; null on the server). */
export function useSeason(): Season | null {
  const id = useSyncExternalStore(subscribeClock, seasonId, () => "");
  return useMemo(() => (id ? activeSeason() : null), [id]);
}

function subscribeSnow(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener("season-snow", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("season-snow", onChange);
  };
}
function snowOn() {
  try { return localStorage.getItem(SNOW_KEY) !== "1"; } catch { return true; }
}
export function useSnow(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribeSnow, snowOn, () => false);
  const set = (next: boolean) => {
    try { localStorage.setItem(SNOW_KEY, next ? "0" : "1"); } catch { /* private mode */ }
    window.dispatchEvent(new Event("season-snow"));
  };
  return [on, set];
}

/**
 * Pages where the season stays out of the way: sign-in, money, reading, chat and admin. Snow over
 * a payment form or a manga page is noise, not cheer.
 */
const QUIET = ["/auth", "/payment", "/pricing", "/reader", "/messages", "/admin", "/creator", "/join", "/invite", "/ref", "/delete-account", "/advertise", "/manga", "/feed"];
export function isQuietPath(path: string | null) {
  if (!path) return true;
  if (/^\/story\/[^/]+\/read(\/|$)/.test(path)) return true; // the chapter reader
  return QUIET.some((p) => path === p || path.startsWith(`${p}/`));
}

/** Mounted once in the root layout: tags <html>, lets it snow, and says hello once a season. */
export default function SeasonLayer() {
  const season = useSeason();
  const [snow] = useSnow();
  const path = usePathname();
  const quiet = isQuietPath(path);

  useEffect(() => {
    const root = document.documentElement;
    if (season) root.dataset.season = season.theme;
    else delete root.dataset.season;
  }, [season]);

  // One greeting per season, never on the home page (its banner already says it) or a quiet page.
  useEffect(() => {
    if (!season || quiet || path === "/") return;
    try {
      if (localStorage.getItem(GREETED_KEY) === season.id) return;
    } catch { return; }
    const t = setTimeout(() => {
      try { localStorage.setItem(GREETED_KEY, season.id); } catch { /* private mode */ }
      // A quiet toast, not a screen-filling rain: it lands on whatever page someone is using.
      toast(`${season.greeting} from everyone at ÍléOtaku`, { id: `season-${season.id}`, icon: "🎄", duration: 4000 });
    }, 2500);
    return () => clearTimeout(t);
  }, [season, quiet, path]);

  if (!season || !snow || quiet) return null;
  return <Snowfall glyphs={season.snow} />;
}

function Snowfall({ glyphs }: { glyphs: string[] }) {
  const flakes = useMemo(() => Array.from({ length: 22 }, (_, i) => ({
    i,
    left: (i * 37 + (i % 7) * 11) % 100,
    size: 7 + ((i * 13) % 9),
    dur: 12 + ((i * 7) % 12),
    delay: -((i * 1.7) % 22),
    glyph: glyphs[i % glyphs.length],
    mobile: i % 3 === 0,
  })), [glyphs]);
  return (
    <div className="snowfall" aria-hidden>
      {flakes.map((f) => (
        <span key={f.i} className={`snowflake ${f.mobile ? "" : "hidden sm:inline"}`}
          style={{ left: `${f.left}%`, fontSize: f.size, "--dur": `${f.dur}s`, "--delay": `${f.delay}s` } as CSSProperties}>
          {f.glyph}
        </span>
      ))}
    </div>
  );
}

/** A string of blinking lights under the navbar while it's Christmas. */
export function SeasonLights() {
  const season = useSeason();
  if (season?.theme !== "christmas") return null;
  return <div className="xmas-lights" aria-hidden />;
}

/** A little tree on the logo. */
export function SeasonLogoMark() {
  const season = useSeason();
  if (season?.theme !== "christmas") return null;
  return <span aria-hidden className="pointer-events-none absolute -right-1.5 -top-2 text-[11px] leading-none">🎄</span>;
}

/** The home page greeting, with the season's limited pack. */
export function SeasonBanner() {
  const season = useSeason();
  const [snow, setSnow] = useSnow();
  if (!season) return null;
  const days = seasonDaysLeft(season);
  return (
    <section className="mx-auto mt-4 max-w-7xl px-4 sm:px-6">
      <div className="relative overflow-hidden rounded-3xl border border-red-500/30 p-4 sm:p-7"
        style={{ background: "linear-gradient(120deg, rgba(192,57,43,0.35), rgba(31,138,76,0.3) 55%, rgba(212,168,67,0.2))" }}>
        <div className="xmas-lights absolute inset-x-0 top-0" aria-hidden />
        <div className="pointer-events-none absolute -right-4 -top-6 select-none text-[5rem] opacity-15 sm:text-[9rem] sm:opacity-20" aria-hidden>🎄</div>
        <p className="font-noto text-[11px] font-semibold uppercase tracking-[0.3em] text-white/80">🔔 Season&apos;s greetings</p>
        <h2 className="mt-1 font-cinzel text-xl font-bold sm:text-4xl"><span className="xmas-banner">{season.greeting}</span></h2>
        <p className="mt-2 hidden max-w-2xl font-noto text-sm text-white/85 sm:block">{season.line}</p>
        <div className="mt-3 flex items-center gap-2 sm:mt-4 sm:flex-wrap">
          {season.packId && (
            <Link href="/packs" className="btn-gold text-sm">
              <Sparkles className="h-4 w-4" /> Christmas pack · {days}d left
            </Link>
          )}
          <button type="button" onClick={() => setSnow(!snow)} className="btn-ghost text-sm" aria-pressed={snow}
            aria-label={snow ? "Stop the snow" : "Let it snow"} title={snow ? "Stop the snow" : "Let it snow"}>
            <Snowflake className="h-4 w-4" /> <span className="hidden sm:inline">{snow ? "Stop snow" : "Let it snow"}</span>
          </button>
        </div>
        {season.packId && (
          <p className="mt-3 hidden font-noto text-[11px] text-white/70 sm:block">Limited edition for Platinum and Oba members. Leaves the store forever on 6 January. Yours for good once you have it.</p>
        )}
      </div>
    </section>
  );
}

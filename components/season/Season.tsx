"use client";

import { useEffect, useMemo, useSyncExternalStore, type CSSProperties } from "react";
import Link from "next/link";
import { Snowflake, Sparkles } from "lucide-react";
import { activeSeason, seasonDaysLeft, type Season } from "@/lib/seasons";
import { playRain } from "@/components/secrets/SecretFx";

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

/** Mounted once in the root layout: tags <html>, lets it snow, and says hello once a day. */
export default function SeasonLayer() {
  const season = useSeason();
  const [snow] = useSnow();

  useEffect(() => {
    const root = document.documentElement;
    if (season) root.dataset.season = season.theme;
    else delete root.dataset.season;
  }, [season]);

  useEffect(() => {
    if (!season) return;
    const today = new Date().toISOString().slice(0, 10);
    try {
      if (localStorage.getItem(GREETED_KEY) === `${season.id}:${today}`) return;
      localStorage.setItem(GREETED_KEY, `${season.id}:${today}`);
    } catch { return; }
    const t = setTimeout(() => playRain(["❄️", "🎄", "🎁", "⭐", "🔔"], { title: `${season.greeting} 🎄`, subtitle: "From everyone at ÍléOtaku" }, `season-${today}`), 1800);
    return () => clearTimeout(t);
  }, [season]);

  if (!season || !snow) return null;
  return <Snowfall glyphs={season.snow} />;
}

function Snowfall({ glyphs }: { glyphs: string[] }) {
  const flakes = useMemo(() => Array.from({ length: 36 }, (_, i) => ({
    i,
    left: (i * 37 + (i % 7) * 11) % 100,
    size: 8 + ((i * 13) % 12),
    dur: 9 + ((i * 7) % 11),
    delay: -((i * 1.7) % 18),
    glyph: glyphs[i % glyphs.length],
    mobile: i % 2 === 0,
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
      <div className="relative overflow-hidden rounded-3xl border border-red-500/30 p-5 sm:p-7"
        style={{ background: "linear-gradient(120deg, rgba(192,57,43,0.35), rgba(31,138,76,0.3) 55%, rgba(212,168,67,0.2))" }}>
        <div className="xmas-lights absolute inset-x-0 top-0" aria-hidden />
        <div className="pointer-events-none absolute -right-4 -top-6 select-none text-[7rem] opacity-20 sm:text-[9rem]" aria-hidden>🎄</div>
        <p className="font-noto text-[11px] font-semibold uppercase tracking-[0.3em] text-white/80">🔔 Season&apos;s greetings</p>
        <h2 className="mt-1 font-cinzel text-2xl font-bold sm:text-4xl"><span className="xmas-banner">{season.greeting}</span></h2>
        <p className="mt-2 max-w-2xl font-noto text-sm text-white/85">{season.line}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {season.packId && (
            <Link href="/packs" className="btn-gold text-sm">
              <Sparkles className="h-4 w-4" /> Christmas 2026 pack · {days} day{days === 1 ? "" : "s"} left
            </Link>
          )}
          <button type="button" onClick={() => setSnow(!snow)} className="btn-ghost text-sm" aria-pressed={snow}>
            <Snowflake className="h-4 w-4" /> {snow ? "Stop the snow" : "Let it snow"}
          </button>
        </div>
        {season.packId && (
          <p className="mt-3 font-noto text-[11px] text-white/70">Limited edition for Platinum and Oba members. Leaves the store forever on 6 January. Yours for good once you have it.</p>
        )}
      </div>
    </section>
  );
}

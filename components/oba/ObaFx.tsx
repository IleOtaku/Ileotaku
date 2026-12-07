"use client";

import { useEffect, useMemo } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { create } from "zustand";
import { ENTRANCES } from "@/lib/oba";
import type { ResolvedFlair } from "@/lib/packs";
import { AuraFrame } from "./AuraFrame";
import { StyledName } from "./FlairName";

/**
 * Oba presence, app-wide. Two kinds of moment:
 *  - an ENTRANCE: the full-screen arrival an Oba member picked (crown, thunder, petals, drums,
 *    dragon) or a pack's (rain, burst, sweep, the Christmas sleigh), played when someone opens
 *    their profile (once per session per member);
 *  - an ARRIVAL: a banner that slides in when an Oba member drops a comment into a post you're
 *    watching ("👑 Ada has arrived"), like a Nitro member landing in a server.
 */
interface ObaFxItem { key: string; kind: "entrance" | "arrival"; flair: ResolvedFlair; name: string; photoURL?: string | null }
interface ObaFxState { queue: ObaFxItem[]; push: (item: ObaFxItem) => void; shift: () => void }

const useObaFx = create<ObaFxState>((set) => ({
  queue: [],
  push: (item) => set((s) => (s.queue.some((q) => q.key === item.key) ? s : { queue: [...s.queue, item].slice(-4) })),
  shift: () => set((s) => ({ queue: s.queue.slice(1) })),
}));

const SEEN_KEY = "oba-entrances-seen";

/** Play an Oba member's entrance, at most once per browser session per member. */
export function playEntrance(flair: ResolvedFlair, name: string, photoURL?: string | null) {
  if (typeof window === "undefined") return;
  try {
    const seen = new Set<string>(JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? "[]"));
    if (seen.has(flair.uid)) return;
    seen.add(flair.uid);
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200)));
  } catch { /* private mode: play anyway */ }
  useObaFx.getState().push({ key: `entrance-${flair.uid}`, kind: "entrance", flair, name, photoURL });
}

/** Preview an entrance (the members hub), ignoring the once-per-session rule. */
export function previewEntrance(flair: ResolvedFlair, name: string, photoURL?: string | null) {
  useObaFx.getState().push({ key: `preview-${Date.now()}`, kind: "entrance", flair, name, photoURL });
}

/** An Oba member arrived where you are (live comments). `key` de-duplicates. */
const arrived = new Set<string>();
export function playArrival(flair: ResolvedFlair, name: string, photoURL: string | null | undefined, key: string) {
  if (arrived.has(key)) return;
  arrived.add(key);
  useObaFx.getState().push({ key, kind: "arrival", flair, name, photoURL });
}

export default function ObaFxLayer() {
  const current = useObaFx((s) => s.queue[0]);
  const shift = useObaFx((s) => s.shift);
  useEffect(() => {
    if (!current) return;
    const t = setTimeout(shift, current.kind === "arrival" ? 3200 : 3600);
    return () => clearTimeout(t);
  }, [current, shift]);
  return (
    <div className="pointer-events-none fixed inset-0 z-[390]" aria-live="polite">
      <AnimatePresence mode="wait">
        {current && (current.kind === "arrival"
          ? <Arrival key={current.key} item={current} />
          : <Entrance key={current.key} item={current} />)}
      </AnimatePresence>
    </div>
  );
}

function Portrait({ item, size }: { item: ObaFxItem; size: number }) {
  const initial = (item.name.trim()[0] ?? "O").toUpperCase();
  return (
    <AuraFrame flair={item.flair} size={size}>
      {item.photoURL ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.photoURL} alt="" referrerPolicy="no-referrer" className="rounded-full object-cover" style={{ width: size, height: size }} />
      ) : (
        <div className="flex items-center justify-center rounded-full bg-bg3 font-cinzel text-gold" style={{ width: size, height: size, fontSize: size * 0.4 }}>{initial}</div>
      )}
    </AuraFrame>
  );
}

function Name({ item, className }: { item: ObaFxItem; className?: string }) {
  const f = item.flair;
  // Someone with only a pack aura/entrance still gets a readable name on the big screen.
  if (!f.nameOn) return <span className={className}>{item.name}</span>;
  return <StyledName look={f} className={className}>{item.name}</StyledName>;
}

/** The colour that leads a member's moment: their pack's, else their Oba accent. */
function leadColour(f: ResolvedFlair): string {
  return f.packEntrance ? f.packAura?.ring[0] ?? f.packName?.colors[0] ?? f.accent : f.accent;
}

function Arrival({ item }: { item: ObaFxItem }) {
  const emoji = item.flair.packEntrance?.emojis[0] ?? ENTRANCES.find((e) => e.id === item.flair.entrance)?.emoji ?? "👑";
  const accent = leadColour(item.flair);
  return (
    <motion.div
      className="absolute inset-x-0 top-[18%] flex justify-center px-4"
      initial={{ y: -40, opacity: 0, scale: 0.9 }}
      animate={{ y: 0, opacity: 1, scale: 1 }}
      exit={{ y: -30, opacity: 0 }}
      transition={{ type: "spring", stiffness: 260, damping: 22 }}
    >
      <div className="flex max-w-[92vw] items-center gap-3 rounded-full border py-1.5 pl-2 pr-5 shadow-2xl backdrop-blur-md"
        style={{ borderColor: `${accent}88`, background: `linear-gradient(90deg, ${accent}33, rgba(0,0,0,0.78) 45%)`, boxShadow: `0 0 28px ${accent}55` }}>
        <Portrait item={item} size={36} />
        <div className="min-w-0 leading-tight">
          <p className="truncate font-syne text-sm font-bold"><Name item={item} /></p>
          <p className="font-noto text-[11px] text-white/80">{emoji} has arrived</p>
        </div>
      </div>
    </motion.div>
  );
}

function Entrance({ item }: { item: ObaFxItem }) {
  if (item.flair.packEntrance) return <PackEntrance item={item} />;
  return <ObaEntrance item={item} />;
}

function ObaEntrance({ item }: { item: ObaFxItem }) {
  const reduce = useReducedMotion();
  const kind = item.flair.entrance;
  const accent = item.flair.accent;
  const bits = useMemo(() => Array.from({ length: 28 }, (_, i) => ({
    i, left: (i * 3.7 + (i % 4) * 9) % 100, delay: (i % 9) * 0.09, dur: 1.4 + (i % 5) * 0.22, rot: (i * 47) % 360,
  })), []);

  return (
    <motion.div className="absolute inset-0 overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
      <div className="absolute inset-0" style={{ background: `radial-gradient(circle at 50% 42%, ${accent}55 0%, rgba(0,0,0,0.9) 65%)` }} />

      {!reduce && kind === "thunder" && (
        <>
          <motion.div className="absolute inset-0 bg-white" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.85, 0, 0.6, 0] }} transition={{ duration: 0.9, times: [0, 0.08, 0.25, 0.33, 1] }} />
          {[18, 50, 80].map((x, i) => (
            <motion.span key={x} className="absolute top-0 text-7xl" style={{ left: `${x}%` }}
              initial={{ y: -120, opacity: 0 }} animate={{ y: ["-10vh", "30vh"], opacity: [0, 1, 0] }} transition={{ duration: 0.5, delay: 0.1 + i * 0.18 }}>⚡</motion.span>
          ))}
        </>
      )}
      {!reduce && kind === "crown" && bits.map((b) => (
        <motion.span key={b.i} className="absolute top-0 text-2xl" style={{ left: `${b.left}%` }}
          initial={{ y: -40, opacity: 0, rotate: 0 }} animate={{ y: "105vh", opacity: [0, 1, 1, 0], rotate: b.rot * 2 }}
          transition={{ duration: b.dur + 0.6, delay: b.delay, ease: "easeIn" }}>
          {b.i % 5 === 0 ? "👑" : b.i % 2 ? "🪙" : "✨"}
        </motion.span>
      ))}
      {!reduce && kind === "petals" && bits.map((b) => (
        <motion.span key={b.i} className="absolute text-3xl" style={{ top: `${b.left}%` }}
          initial={{ x: b.i % 2 ? "-10vw" : "110vw", opacity: 0, rotate: 0 }}
          animate={{ x: b.i % 2 ? "110vw" : "-10vw", opacity: [0, 1, 1, 0], rotate: b.rot }}
          transition={{ duration: b.dur + 0.8, delay: b.delay, ease: "easeInOut" }}>
          {b.i % 3 ? "🌸" : "✿"}
        </motion.span>
      ))}
      {!reduce && kind === "drums" && [0, 1, 2, 3].map((i) => (
        <motion.div key={i} className="absolute left-1/2 top-[42%] rounded-full border-4"
          style={{ borderColor: accent, width: 120, height: 120 }}
          initial={{ x: "-50%", y: "-50%", scale: 0.4, opacity: 0.9 }}
          animate={{ x: "-50%", y: "-50%", scale: 6, opacity: 0 }}
          transition={{ duration: 1.2, delay: i * 0.42, ease: "easeOut" }} />
      ))}
      {!reduce && kind === "dragon" && (
        <motion.span className="absolute top-[30%] text-[7rem] sm:text-[10rem]"
          initial={{ x: "-30vw", y: 0, rotate: -8 }} animate={{ x: "120vw", y: [0, -40, 20, -10], rotate: [-8, 6, -4] }}
          transition={{ duration: 1.6, ease: "easeInOut" }}
          style={{ filter: `drop-shadow(0 0 30px ${accent})` }}>🐉</motion.span>
      )}

      <motion.div
        className="absolute inset-x-0 top-[42%] flex -translate-y-1/2 flex-col items-center gap-4 px-6 text-center"
        initial={{ scale: kind === "thunder" ? 1.6 : 0.6, opacity: 0, y: kind === "crown" ? -60 : 0 }}
        animate={{ scale: 1, opacity: 1, y: 0, ...(kind === "drums" && !reduce ? { rotate: [0, -2, 2, -2, 0] } : {}) }}
        transition={{ delay: kind === "dragon" ? 0.9 : kind === "thunder" ? 0.15 : 0.35, type: "spring", stiffness: 220, damping: 16 }}
      >
        <div className="relative">
          {kind === "crown" && (
            <motion.span className="absolute left-1/2 -top-14 text-6xl"
              initial={{ x: "-50%", y: -200, rotate: -20 }} animate={{ x: "-50%", y: 0, rotate: 0 }}
              transition={{ delay: 0.9, type: "spring", stiffness: 180, damping: 12 }}>👑</motion.span>
          )}
          <Portrait item={item} size={112} />
        </div>
        <p className="font-cinzel text-xs uppercase tracking-[0.45em] text-gold drop-shadow">Oba has entered</p>
        <p className="max-w-[90vw] truncate font-cinzel text-3xl font-bold drop-shadow-[0_2px_12px_rgba(0,0,0,0.8)] sm:text-5xl"><Name item={item} /></p>
      </motion.div>
    </motion.div>
  );
}

/** A pack's entrance (lib/packs.ts): rain, burst, sweep, or the Christmas 2026 sleigh ride. */
function PackEntrance({ item }: { item: ObaFxItem }) {
  const reduce = useReducedMotion();
  const pe = item.flair.packEntrance!;
  const accent = leadColour(item.flair);
  const glyphs = pe.emojis.length ? pe.emojis : ["✨"];
  const bits = useMemo(() => Array.from({ length: 30 }, (_, i) => ({
    i, pos: (i * 3.3 + (i % 5) * 7) % 100, delay: (i % 10) * 0.08, dur: 1.5 + (i % 5) * 0.25, rot: (i * 53) % 360,
    angle: (i / 30) * Math.PI * 2, dist: 35 + (i % 4) * 12,
  })), []);
  const g = (i: number) => glyphs[i % glyphs.length];
  const sleigh = pe.style === "sleigh";

  return (
    <motion.div className="absolute inset-0 overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
      <div className="absolute inset-0" style={{
        background: sleigh
          ? "radial-gradient(circle at 50% 40%, rgba(20,90,52,0.9) 0%, rgba(110,18,18,0.9) 42%, rgba(2,6,23,0.97) 75%)"
          : `radial-gradient(circle at 50% 42%, ${accent}55 0%, rgba(0,0,0,0.9) 65%)`,
      }} />

      {!reduce && (pe.style === "rain" || sleigh) && bits.map((b) => (
        <motion.span key={b.i} className="absolute top-0 text-2xl" style={{ left: `${b.pos}%` }}
          initial={{ y: -40, opacity: 0, rotate: 0 }}
          animate={{ y: "105vh", opacity: [0, 1, 1, 0], rotate: sleigh ? b.rot / 3 : b.rot * 2, x: sleigh ? [0, 14, -10, 8] : 0 }}
          transition={{ duration: (sleigh ? 2.6 : 1.4) + b.dur * 0.6, delay: b.delay, ease: sleigh ? "linear" : "easeIn" }}>
          {sleigh ? (b.i % 3 ? "❄️" : g(b.i)) : g(b.i)}
        </motion.span>
      ))}
      {!reduce && pe.style === "burst" && bits.map((b) => (
        <motion.span key={b.i} className="absolute left-1/2 top-[42%] text-3xl"
          initial={{ x: "-50%", y: "-50%", scale: 0.2, opacity: 1 }}
          animate={{ x: `calc(-50% + ${Math.cos(b.angle) * b.dist}vw)`, y: `calc(-50% + ${Math.sin(b.angle) * b.dist}vh)`, scale: 1.2, opacity: 0, rotate: b.rot }}
          transition={{ duration: 1.3, delay: 0.15 + (b.i % 3) * 0.12, ease: "easeOut" }}>
          {g(b.i)}
        </motion.span>
      ))}
      {!reduce && pe.style === "sweep" && bits.map((b) => (
        <motion.span key={b.i} className="absolute text-3xl" style={{ top: `${b.pos}%` }}
          initial={{ x: b.i % 2 ? "-10vw" : "110vw", opacity: 0 }}
          animate={{ x: b.i % 2 ? "110vw" : "-10vw", opacity: [0, 1, 1, 0], rotate: b.rot }}
          transition={{ duration: b.dur + 0.8, delay: b.delay, ease: "easeInOut" }}>
          {g(b.i)}
        </motion.span>
      ))}
      {!reduce && sleigh && (
        <motion.div className="absolute top-[12%] flex items-end gap-1 whitespace-nowrap text-5xl sm:text-7xl"
          initial={{ x: "110vw", y: 30 }} animate={{ x: "-120vw", y: [30, -10, 10, -20] }}
          transition={{ duration: 2.8, ease: "easeInOut" }}
          style={{ filter: "drop-shadow(0 0 18px rgba(255,215,106,0.7))" }}>
          <span>🦌</span><span>🦌</span><span className="text-4xl sm:text-6xl">✨</span><span>🛷</span>
          <span className="ml-2 text-3xl sm:text-4xl">✨✨</span>
        </motion.div>
      )}

      <motion.div
        className="absolute inset-x-0 top-[42%] flex -translate-y-1/2 flex-col items-center gap-4 px-6 text-center"
        initial={{ scale: pe.style === "burst" ? 1.4 : 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: sleigh ? 1.1 : 0.3, type: "spring", stiffness: 220, damping: 16 }}
      >
        <div className="relative">
          {sleigh && <span className="absolute -top-9 left-1/2 -translate-x-1/2 -rotate-12 text-5xl">🎅</span>}
          <Portrait item={item} size={112} />
        </div>
        {pe.banner ? (
          <p className={`font-cinzel text-sm font-bold uppercase tracking-[0.35em] drop-shadow ${sleigh ? "xmas-banner" : ""}`}
            style={sleigh ? undefined : { color: accent }}>{pe.banner}</p>
        ) : (
          <p className="font-cinzel text-xs uppercase tracking-[0.45em] text-white/80 drop-shadow">{item.flair.oba ? "Oba has entered" : "has entered"}</p>
        )}
        <p className="max-w-[90vw] truncate font-cinzel text-3xl font-bold drop-shadow-[0_2px_12px_rgba(0,0,0,0.8)] sm:text-5xl"><Name item={item} /></p>
      </motion.div>
    </motion.div>
  );
}

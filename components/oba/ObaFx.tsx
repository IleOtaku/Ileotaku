"use client";

import { useEffect, useMemo } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { create } from "zustand";
import { ENTRANCES } from "@/lib/oba";
import { lightningBranch, lightningPath } from "@/lib/fxArt";
import type { ResolvedFlair } from "@/lib/packs";
import { AuraFrame } from "./AuraFrame";
import { StyledName } from "./FlairName";
import { FxSprite } from "./FxSprite";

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
  const token = item.flair.packEntrance?.emojis[0] ?? ENTRANCES.find((e) => e.id === item.flair.entrance)?.sprite ?? "crown";
  const accent = leadColour(item.flair);
  return (
    <motion.div
      className="absolute inset-x-0 top-[18%] flex justify-center px-4"
      initial={{ y: -40, opacity: 0, scale: 0.9 }}
      animate={{ y: 0, opacity: 1, scale: 1 }}
      exit={{ y: -30, opacity: 0 }}
      transition={{ type: "spring", stiffness: 260, damping: 22 }}
    >
      <div className="relative flex max-w-[92vw] items-center gap-3 overflow-hidden rounded-full border py-1.5 pl-2 pr-5 shadow-2xl backdrop-blur-md"
        style={{ borderColor: `${accent}88`, background: `linear-gradient(90deg, ${accent}33, rgba(0,0,0,0.78) 45%)`, boxShadow: `0 0 28px ${accent}55` }}>
        <span aria-hidden className="fx-sheen pointer-events-none absolute inset-0" />
        <Portrait item={item} size={36} />
        <div className="min-w-0 leading-tight">
          <p className="truncate font-syne text-sm font-bold"><Name item={item} /></p>
          <p className="flex items-center gap-1.5 font-noto text-[11px] text-white/80">
            <FxSprite token={token} accent={accent} size={14} className="fx-tumble" /> has arrived
          </p>
        </div>
      </div>
    </motion.div>
  );
}

function Entrance({ item }: { item: ObaFxItem }) {
  if (item.flair.packEntrance) return <PackEntrance item={item} />;
  return <ObaEntrance item={item} />;
}

/** Deterministic scatter, so a member's entrance plays the same way every time. */
const rand = (i: number, salt = 0) => { const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453; return x - Math.floor(x); };
const scatter = (n: number) => Array.from({ length: n }, (_, i) => ({
  i, pos: rand(i, 1) * 100, delay: rand(i, 2) * 0.9, dur: 1.3 + rand(i, 3) * 1.1, rot: (rand(i, 4) - 0.5) * 720,
  depth: 0.55 + rand(i, 5) * 0.9, angle: (i / n) * Math.PI * 2 + rand(i, 6) * 0.4, dist: 28 + rand(i, 7) * 26,
}));

/** Slow-turning rays of light and a glowing floor ring behind the portrait. */
function Stage({ accent, second }: { accent: string; second?: string }) {
  return (
    <>
      <div aria-hidden className="fx-rays absolute left-1/2 top-[42%] h-[160vmax] w-[160vmax] -translate-x-1/2 -translate-y-1/2"
        style={{ background: `repeating-conic-gradient(from 0deg, ${accent}22 0deg 6deg, transparent 6deg 18deg)`, maskImage: "radial-gradient(circle, black 0%, transparent 45%)", WebkitMaskImage: "radial-gradient(circle, black 0%, transparent 45%)" }} />
      <div aria-hidden className="fx-floor absolute left-1/2 top-[42%] h-56 w-56 -translate-x-1/2 rounded-full"
        style={{ border: `3px dashed ${accent}`, boxShadow: `0 0 40px ${second ?? accent}aa, inset 0 0 30px ${accent}66` }} />
    </>
  );
}

function ObaEntrance({ item }: { item: ObaFxItem }) {
  const reduce = useReducedMotion();
  const kind = item.flair.entrance;
  const accent = item.flair.accent;
  const bits = useMemo(() => scatter(30), []);

  return (
    <motion.div className="absolute inset-0 overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
      <div className="absolute inset-0" style={{ background: `radial-gradient(circle at 50% 42%, ${accent}55 0%, rgba(0,0,0,0.92) 65%)` }} />
      {!reduce && <Stage accent={accent} />}

      {/* Coronation: spinning gold coins and sparkles rain down. */}
      {!reduce && kind === "crown" && bits.map((b) => (
        <motion.span key={b.i} className="absolute top-0" style={{ left: `${b.pos}%`, fontSize: 18 + b.depth * 18, zIndex: b.depth > 1 ? 3 : 0, opacity: 0.6 + b.depth * 0.3 }}
          initial={{ y: -60, opacity: 0 }} animate={{ y: "110vh", opacity: [0, 1, 1, 0] }}
          transition={{ duration: (b.dur + 0.5) / Math.sqrt(b.depth), delay: b.delay, ease: "easeIn" }}>
          {b.i % 3 === 0
            ? <FxSprite token="sparkle" accent="#ffd76a" className="fx-tumble block" />
            : <FxSprite token="coin" className="fx-coin block" style={{ animationDelay: `${-b.delay}s` }} />}
        </motion.span>
      ))}

      {/* Thunderclap: the screen flashes and real branching lightning splits it. */}
      {!reduce && kind === "thunder" && (
        <>
          <motion.div className="absolute inset-0 bg-white" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.85, 0, 0.6, 0] }} transition={{ duration: 0.9, times: [0, 0.08, 0.25, 0.33, 1] }} />
          {[12, 48, 82].map((x, i) => (
            <motion.svg key={x} viewBox="0 0 100 300" preserveAspectRatio="none" className="absolute top-0 h-[75vh] w-[22vw]" style={{ left: `${x - 11}%`, filter: `drop-shadow(0 0 12px ${accent}) drop-shadow(0 0 4px #fff)` }}
              initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 0.15, 1, 0] }} transition={{ duration: 0.7, delay: 0.05 + i * 0.22, times: [0, 0.1, 0.3, 0.4, 1] }}>
              <path d={lightningPath(i + 2)} fill="none" stroke={accent} strokeWidth={9} strokeOpacity={0.4} strokeLinejoin="round" />
              <path d={lightningPath(i + 2)} fill="none" stroke="#ffffff" strokeWidth={3} strokeLinejoin="round" />
              <path d={lightningBranch(i + 2)} fill="none" stroke="#e8f4ff" strokeWidth={1.6} strokeLinejoin="round" />
            </motion.svg>
          ))}
        </>
      )}

      {/* Petal storm: sakura tumbling across in a wall. */}
      {!reduce && kind === "petals" && bits.map((b) => (
        <motion.span key={b.i} className="absolute" style={{ top: `${b.pos}%`, fontSize: 16 + b.depth * 22, zIndex: b.depth > 1 ? 3 : 0 }}
          initial={{ x: b.i % 2 ? "-12vw" : "112vw", opacity: 0 }}
          animate={{ x: b.i % 2 ? "112vw" : "-12vw", y: [0, 40, -20, 60], opacity: [0, 1, 1, 0], rotate: b.rot }}
          transition={{ duration: (b.dur + 1) / Math.sqrt(b.depth), delay: b.delay, ease: "easeInOut" }}>
          <FxSprite token={b.i % 3 ? "petal" : "blossom"} className="fx-tumble block" style={{ animationDuration: `${1.2 + b.depth}s` }} />
        </motion.span>
      ))}

      {/* Talking drums: four drums beat at the corners while the ground ripples. */}
      {!reduce && kind === "drums" && (
        <>
          {[0, 1, 2, 3].map((i) => (
            <motion.div key={i} className="absolute left-1/2 top-[42%] rounded-full border-4"
              style={{ borderColor: accent, width: 120, height: 120 }}
              initial={{ x: "-50%", y: "-50%", scale: 0.4, opacity: 0.9 }}
              animate={{ x: "-50%", y: "-50%", scale: 6, opacity: 0 }}
              transition={{ duration: 1.2, delay: i * 0.42, ease: "easeOut" }} />
          ))}
          {[[8, 14], [80, 14], [8, 70], [80, 70]].map(([x, y], i) => (
            <motion.span key={i} className="absolute text-[64px] sm:text-[96px]" style={{ left: `${x}%`, top: `${y}%` }}
              initial={{ scale: 0, rotate: i % 2 ? 12 : -12 }} animate={{ scale: [0, 1.15, 0.92, 1.12, 0.95, 1.1, 1], rotate: i % 2 ? [12, 4, 12] : [-12, -4, -12] }}
              transition={{ duration: 2.2, delay: 0.1 + i * 0.08 }}>
              <FxSprite token="drum" className="block" style={{ filter: `drop-shadow(0 0 16px ${accent})` }} />
            </motion.span>
          ))}
        </>
      )}

      {/* Dragon flight: a jade dragon weaves across, its body following its head. */}
      {!reduce && kind === "dragon" && <Dragon accent={accent} />}

      <motion.div
        className="absolute inset-x-0 top-[42%] flex -translate-y-1/2 flex-col items-center gap-4 px-6 text-center"
        initial={{ scale: kind === "thunder" ? 1.6 : 0.6, opacity: 0, y: kind === "crown" ? -60 : 0 }}
        animate={{ scale: 1, opacity: 1, y: 0, ...(kind === "drums" && !reduce ? { rotate: [0, -2, 2, -2, 0] } : {}) }}
        transition={{ delay: kind === "dragon" ? 1.2 : kind === "thunder" ? 0.15 : 0.35, type: "spring", stiffness: 220, damping: 16, rotate: { type: "tween", duration: 0.7, ease: "easeInOut", delay: 0.35 } }}
      >
        <div className="relative">
          {kind === "crown" && (
            <>
              <motion.span className="absolute left-1/2 -top-[60px] z-10 block w-[84px]"
                initial={{ x: "-50%", y: -220, rotate: -20, rotateY: 540 }} animate={{ x: "-50%", y: 0, rotate: 0, rotateY: 0 }}
                transition={{ delay: 0.9, type: "spring", stiffness: 160, damping: 13 }}>
                <FxSprite token="crown" size={84} style={{ filter: "drop-shadow(0 0 14px rgba(255,215,106,0.8))" }} />
              </motion.span>
              {!reduce && Array.from({ length: 12 }, (_, i) => (
                <motion.span key={i} className="absolute left-1/2 -top-6 block"
                  initial={{ x: "-50%", y: 0, scale: 0, opacity: 0 }}
                  animate={{ x: `calc(-50% + ${Math.cos((i / 12) * Math.PI * 2) * 110}px)`, y: Math.sin((i / 12) * Math.PI * 2) * 70, scale: [0, 1.2, 0.6], opacity: [0, 1, 0] }}
                  transition={{ delay: 1.25, duration: 0.9, ease: "easeOut" }}>
                  <FxSprite token="spark" accent="#ffd76a" size={22} />
                </motion.span>
              ))}
            </>
          )}
          {kind === "thunder" && !reduce && Array.from({ length: 6 }, (_, i) => (
            <motion.span key={i} className="absolute left-1/2 top-1/2 block"
              style={{ x: "-50%", y: "-50%", rotate: i * 60, translateX: Math.cos((i / 6) * Math.PI * 2) * 84, translateY: Math.sin((i / 6) * Math.PI * 2) * 84 }}
              initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 0, 1, 0, 1, 0] }} transition={{ delay: 0.5 + i * 0.07, duration: 1.6 }}>
              <FxSprite token="bolt" accent={accent} size={28} />
            </motion.span>
          ))}
          <Portrait item={item} size={112} />
        </div>
        <p className="font-cinzel text-xs uppercase tracking-[0.45em] text-gold drop-shadow">Oba has entered</p>
        <p className="max-w-[90vw] truncate font-cinzel text-3xl font-bold drop-shadow-[0_2px_12px_rgba(0,0,0,0.8)] sm:text-5xl"><Name item={item} /></p>
      </motion.div>
    </motion.div>
  );
}

/**
 * The dragon: a head and a chain of scaled body plates that all follow the same weaving path,
 * each a beat behind the one in front, so the body ripples after the head like a real serpent.
 */
function Dragon({ accent }: { accent: string }) {
  const segments = 16;
  const ys = ["0vh", "-9vh", "6vh", "-7vh", "4vh", "-3vh"];
  return (
    <div aria-hidden className="absolute inset-x-0 top-[24%] h-0">
      {Array.from({ length: segments }, (_, k) => {
        const i = segments - k; // draw the tail first so the head sits on top
        const head = i === 0;
        const size = head ? 150 : Math.max(34, 96 - i * 4);
        return (
          <motion.span key={i} className="absolute left-0 top-0 block" style={{ width: size, height: size, marginTop: -size / 2, zIndex: segments - i }}
            initial={{ x: "-30vw", y: 0, opacity: 0 }}
            animate={{ x: ["-30vw", "130vw"], y: ys, rotate: [0, -14, 12, -10, 8, 0], opacity: [0, 1, 1, 1, 1, 0.6] }}
            transition={{ duration: 2.1, delay: i * 0.055, ease: "easeInOut" }}>
            <FxSprite token={head ? "dragon" : i === segments - 1 ? "leaf" : "dragonScale"} accent={accent} className="block h-full w-full"
              style={{ filter: `drop-shadow(0 0 ${head ? 22 : 10}px ${head ? "#3fe0b0" : accent}88)`, transform: i === segments - 1 ? "rotate(-90deg)" : undefined }} />
          </motion.span>
        );
      })}
    </div>
  );
}

/** A pack's entrance (lib/packs.ts): rain, burst, sweep, or the Christmas 2026 sleigh ride. */
function PackEntrance({ item }: { item: ObaFxItem }) {
  const reduce = useReducedMotion();
  const pe = item.flair.packEntrance!;
  const accent = leadColour(item.flair);
  const second = item.flair.packAura?.ring[1] ?? item.flair.packName?.colors[1] ?? accent;
  const tokens = pe.emojis.length ? pe.emojis : ["sparkle"];
  const bits = useMemo(() => scatter(30), []);
  const t = (i: number) => tokens[i % tokens.length];
  const sleigh = pe.style === "sleigh";

  return (
    <motion.div className="absolute inset-0 overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
      <div className="absolute inset-0" style={{
        background: sleigh
          ? "radial-gradient(circle at 50% 40%, rgba(20,90,52,0.9) 0%, rgba(110,18,18,0.9) 42%, rgba(2,6,23,0.97) 75%)"
          : `radial-gradient(circle at 50% 42%, ${accent}55 0%, rgba(0,0,0,0.9) 65%)`,
      }} />
      {!reduce && <Stage accent={sleigh ? "#ffd76a" : accent} second={second} />}

      {!reduce && (pe.style === "rain" || sleigh) && bits.map((b) => (
        <motion.span key={b.i} className="absolute top-0" style={{ left: `${b.pos}%`, fontSize: 14 + b.depth * 18, zIndex: b.depth > 1 ? 3 : 0 }}
          initial={{ y: -50, opacity: 0 }}
          animate={{ y: "110vh", opacity: [0, 1, 1, 0], x: sleigh ? [0, 16, -12, 10] : 0 }}
          transition={{ duration: ((sleigh ? 2.6 : 1.4) + b.dur * 0.6) / Math.sqrt(b.depth), delay: b.delay, ease: sleigh ? "linear" : "easeIn" }}>
          <FxSprite token={sleigh && b.i % 3 ? "snowflake" : t(b.i)} accent={accent} second={second} className="fx-tumble block" style={{ animationDuration: `${1.4 + b.depth}s` }} />
        </motion.span>
      ))}
      {!reduce && pe.style === "burst" && bits.map((b) => (
        <motion.span key={b.i} className="absolute left-1/2 top-[42%]" style={{ fontSize: 18 + b.depth * 20 }}
          initial={{ x: "-50%", y: "-50%", scale: 0.2, opacity: 1 }}
          animate={{ x: `calc(-50% + ${Math.cos(b.angle) * b.dist}vw)`, y: `calc(-50% + ${Math.sin(b.angle) * b.dist}vh)`, scale: 1 + b.depth * 0.5, opacity: 0, rotate: b.rot }}
          transition={{ duration: 1.3, delay: 0.15 + (b.i % 3) * 0.12, ease: "easeOut" }}>
          <FxSprite token={t(b.i)} accent={accent} second={second} className="fx-tumble block" />
        </motion.span>
      ))}
      {!reduce && pe.style === "sweep" && bits.map((b) => (
        <motion.span key={b.i} className="absolute" style={{ top: `${b.pos}%`, fontSize: 18 + b.depth * 18 }}
          initial={{ x: b.i % 2 ? "-12vw" : "112vw", opacity: 0 }}
          animate={{ x: b.i % 2 ? "112vw" : "-12vw", y: [0, 30, -20, 40], opacity: [0, 1, 1, 0], rotate: b.rot }}
          transition={{ duration: (b.dur + 0.8) / Math.sqrt(b.depth), delay: b.delay, ease: "easeInOut" }}>
          <FxSprite token={t(b.i)} accent={accent} second={second} className="fx-tumble block" />
        </motion.span>
      ))}
      {/* The sleigh crosses the sky trailing gold sparkles. */}
      {!reduce && sleigh && Array.from({ length: 10 }, (_, k) => {
        const i = 10 - k;
        const lead = i === 0;
        return (
          <motion.span key={i} className="absolute top-[12%] block" style={{ width: lead ? 130 : 30, height: lead ? 130 : 30, zIndex: 10 - i }}
            initial={{ x: "112vw", y: 30, opacity: 0 }} animate={{ x: "-130vw", y: [30, -10, 10, -20], opacity: lead ? [0, 1, 1, 1] : [0, 0.9, 0.5, 0] }}
            transition={{ duration: 2.8, delay: i * 0.06, ease: "easeInOut" }}>
            <FxSprite token={lead ? "sleigh" : "sparkle"} accent="#ffd76a" className={`block h-full w-full ${lead ? "" : "fx-tumble"}`}
              style={{ filter: "drop-shadow(0 0 14px rgba(255,215,106,0.75))", transform: lead ? "scaleX(-1)" : undefined }} />
          </motion.span>
        );
      })}

      <motion.div
        className="absolute inset-x-0 top-[42%] flex -translate-y-1/2 flex-col items-center gap-4 px-6 text-center"
        initial={{ scale: pe.style === "burst" ? 1.4 : 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: sleigh ? 1.1 : 0.3, type: "spring", stiffness: 220, damping: 16 }}
      >
        <div className="relative">
          {sleigh && <span className="absolute -top-10 left-1/2 z-10 block w-[60px] -translate-x-1/4 -rotate-12"><FxSprite token="hat" size={60} /></span>}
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

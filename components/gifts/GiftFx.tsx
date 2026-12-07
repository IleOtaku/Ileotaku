"use client";

import { useEffect, useMemo } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { create } from "zustand";
import { giftById, giftIsFullScreen, giftLabel, type GiftStamp } from "@/lib/gifts";

/**
 * Gift animations, app-wide. Anything can call playGift() (the sender after a send, viewers of a
 * post when a gift comment lands, a DM thread when a gift message arrives) and this layer plays
 * it: small gifts float up with a TikTok-style "X sent Y ×N" pill; blaze/legend/mythic gifts take
 * the whole screen with particles, light rays and, for the mythic ones, a crowning banner.
 */
interface GiftFxItem { key: string; stamp: GiftStamp; from: string; to?: string }
interface GiftFxState { queue: GiftFxItem[]; push: (item: GiftFxItem) => void; shift: () => void }

const useGiftFx = create<GiftFxState>((set) => ({
  queue: [],
  push: (item) => set((s) => (s.queue.some((q) => q.key === item.key) ? s : { queue: [...s.queue, item].slice(-6) })),
  shift: () => set((s) => ({ queue: s.queue.slice(1) })),
}));

/** Play a gift. `key` de-duplicates (e.g. the comment id), so a re-render never replays it. */
export function playGift(stamp: GiftStamp, from: string, to?: string, key = `${stamp.id}-${Date.now()}`) {
  useGiftFx.getState().push({ key, stamp, from, to });
}

function durationOf(stamp: GiftStamp): number {
  const t = stamp.tier;
  return t === "mythic" ? 6500 : t === "legend" ? 5000 : t === "blaze" ? 4000 : 2600;
}

export default function GiftFxLayer() {
  const current = useGiftFx((s) => s.queue[0]);
  const shift = useGiftFx((s) => s.shift);
  useEffect(() => {
    if (!current) return;
    const t = setTimeout(shift, durationOf(current.stamp));
    return () => clearTimeout(t);
  }, [current, shift]);

  return (
    <div className="pointer-events-none fixed inset-0 z-[400]" aria-live="polite">
      <AnimatePresence mode="wait">
        {current && (giftIsFullScreen(current.stamp, current.stamp.quantity)
          ? <FullScreenGift key={current.key} item={current} />
          : <FloatGift key={current.key} item={current} />)}
      </AnimatePresence>
    </div>
  );
}

function Pill({ item }: { item: GiftFxItem }) {
  const { stamp, from, to } = item;
  return (
    <div className="flex max-w-[86vw] items-center gap-2 rounded-full border border-white/15 bg-black/70 py-1.5 pl-1.5 pr-4 text-white shadow-2xl backdrop-blur-md">
      <span className="flex h-9 w-9 items-center justify-center rounded-full text-xl" style={{ background: `linear-gradient(135deg, ${colorsOf(stamp)[0]}, ${colorsOf(stamp)[1]})` }}>
        {stamp.emoji}
      </span>
      <div className="min-w-0 leading-tight">
        <p className="truncate font-syne text-[13px] font-bold">{from}</p>
        <p className="truncate font-noto text-[11px] text-white/80">sent {giftLabel(stamp, 1)}{to ? ` to ${to}` : ""}</p>
      </div>
      {stamp.quantity > 1 && (
        <motion.span initial={{ scale: 2.2, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="ml-1 font-cinzel text-2xl font-black italic text-gold drop-shadow">
          ×{stamp.quantity}
        </motion.span>
      )}
    </div>
  );
}

function colorsOf(stamp: GiftStamp): [string, string] {
  return giftById(stamp.id)?.colors ?? ["#b8860b", "#ffd76a"];
}

/** Small gifts: a pill slides in on the left and the gift floats up from the bottom. */
function FloatGift({ item }: { item: GiftFxItem }) {
  const reduce = useReducedMotion();
  const floaters = Math.min(item.stamp.quantity, 8);
  return (
    <motion.div className="absolute inset-0" initial={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="absolute left-3 top-[38%]" initial={{ x: -260, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -260, opacity: 0 }} transition={{ type: "spring", stiffness: 260, damping: 24 }}>
        <Pill item={item} />
      </motion.div>
      {!reduce && Array.from({ length: floaters }, (_, i) => (
        <motion.span
          key={i}
          className="absolute bottom-24 text-5xl drop-shadow-[0_6px_18px_rgba(0,0,0,0.5)]"
          style={{ left: `${44 + (i % 2 ? 1 : -1) * (i * 3)}%` }}
          initial={{ y: 0, opacity: 0, scale: 0.4 }}
          animate={{ y: -320 - i * 18, opacity: [0, 1, 1, 0], scale: [0.4, 1.25, 1, 0.9], x: [0, (i % 2 ? 24 : -24), 0] }}
          transition={{ duration: 2.2, delay: i * 0.12, ease: "easeOut" }}
        >
          {item.stamp.emoji}
        </motion.span>
      ))}
    </motion.div>
  );
}

/** Big gifts: dimmed stage in the gift's colours, the gift zooms in, particles burst, rays turn.
 * Legend adds a shake and flashes; mythic adds falling gold and a crowning banner. */
function FullScreenGift({ item }: { item: GiftFxItem }) {
  const reduce = useReducedMotion();
  const { stamp, from, to } = item;
  const [c1, c2] = colorsOf(stamp);
  const legend = stamp.tier === "legend" || stamp.tier === "mythic";
  const mythic = stamp.tier === "mythic";
  const particles = useMemo(() => Array.from({ length: mythic ? 36 : legend ? 26 : 18 }, (_, i) => {
    const angle = (i / (mythic ? 36 : legend ? 26 : 18)) * Math.PI * 2;
    const dist = 180 + ((i * 37) % 140);
    return { i, dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist, rot: (i * 53) % 360, size: 18 + ((i * 7) % 22) };
  }), [legend, mythic]);
  const rain = useMemo(() => (mythic ? Array.from({ length: 40 }, (_, i) => ({ i, left: (i * 2.5 + (i % 3) * 7) % 100, delay: (i % 10) * 0.18, dur: 2.2 + (i % 5) * 0.3 })) : []), [mythic]);

  return (
    <motion.div className="absolute inset-0 overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
      <div className="absolute inset-0" style={{ background: `radial-gradient(circle at 50% 45%, ${c2}55 0%, ${c1}66 35%, rgba(0,0,0,0.82) 75%)` }} />
      {!reduce && (
        <motion.div
          className="absolute left-1/2 top-[45%] h-[160vmax] w-[160vmax] opacity-40"
          initial={{ x: "-50%", y: "-50%", rotate: 0 }}
          style={{ background: `repeating-conic-gradient(from 0deg, ${c2}66 0deg 8deg, transparent 8deg 22deg)` }}
          animate={{ x: "-50%", y: "-50%", rotate: 360 }}
          transition={{ duration: 14, ease: "linear", repeat: Infinity }}
        />
      )}
      {legend && !reduce && (
        <motion.div className="absolute inset-0 bg-white" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.55, 0, 0.35, 0] }} transition={{ duration: 1.1, times: [0, 0.1, 0.3, 0.4, 1] }} />
      )}
      <div className="absolute inset-x-0 top-[45%] flex h-0 items-center justify-center">
      <motion.div
        className="relative"
        animate={legend && !reduce ? { x: [0, -8, 8, -6, 6, 0] } : undefined}
        transition={{ duration: 0.6, delay: 0.35 }}
      >
        <motion.div
          className="select-none text-[9rem] leading-none drop-shadow-[0_12px_40px_rgba(0,0,0,0.6)] sm:text-[12rem]"
          initial={{ scale: 0, rotate: -30 }}
          animate={reduce ? { scale: 1, rotate: 0 } : { scale: [0, 1.35, 1, 1.06, 1], rotate: [-30, 8, 0] }}
          transition={{ duration: 1.1, ease: "easeOut" }}
        >
          {stamp.emoji}
        </motion.div>
        {!reduce && particles.map((p) => (
          <motion.span
            key={p.i}
            className="absolute left-1/2 top-1/2"
            style={{ fontSize: p.size }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 0.3, rotate: 0 }}
            animate={{ x: p.dx, y: p.dy, opacity: [0, 1, 0], scale: [0.3, 1, 0.6], rotate: p.rot }}
            transition={{ duration: 1.6, delay: 0.45 + (p.i % 6) * 0.05, ease: "easeOut" }}
          >
            {p.i % 3 === 0 ? stamp.emoji : p.i % 3 === 1 ? "✦" : "✨"}
          </motion.span>
        ))}
      </motion.div>
      </div>
      {rain.map((r) => (
        <motion.span
          key={r.i}
          className="absolute top-0 text-2xl"
          style={{ left: `${r.left}%` }}
          initial={{ y: -40, opacity: 0, rotate: 0 }}
          animate={{ y: "105vh", opacity: [0, 1, 1, 0], rotate: 540 }}
          transition={{ duration: r.dur, delay: 0.8 + r.delay, ease: "easeIn" }}
        >
          {r.i % 4 === 0 ? "👑" : r.i % 2 ? "🪙" : "✨"}
        </motion.span>
      ))}
      <motion.div
        className="absolute inset-x-0 bottom-[16%] flex flex-col items-center gap-2 px-6 text-center"
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.7, type: "spring", stiffness: 200, damping: 20 }}
      >
        {mythic && (
          <p className="font-cinzel text-xs uppercase tracking-[0.4em] text-gold drop-shadow">A royal gift</p>
        )}
        <p className="font-cinzel text-2xl font-bold text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.8)] sm:text-4xl">
          {giftLabel(stamp, stamp.quantity)}
        </p>
        <p className="font-noto text-sm text-white/90 drop-shadow sm:text-base">
          <strong className="text-gold">{from}</strong>{to ? <> → <strong>{to}</strong></> : null}
        </p>
        {stamp.note && <p className="max-w-md font-noto text-sm italic text-white/80">&ldquo;{stamp.note}&rdquo;</p>}
      </motion.div>
    </motion.div>
  );
}

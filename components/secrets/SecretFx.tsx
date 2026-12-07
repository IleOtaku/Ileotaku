"use client";

import { useEffect, useMemo } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { create } from "zustand";

/**
 * A light, app-wide emoji rain used by the hidden features: chat word effects, the Konami code,
 * secret achievements and creator earning milestones. Optional banner text rides on top.
 */
interface Rain { key: string; emojis: string[]; banner?: { title: string; subtitle?: string } }
const useRain = create<{ queue: Rain[]; push: (r: Rain) => void; shift: () => void }>((set) => ({
  queue: [],
  push: (r) => set((s) => (s.queue.some((q) => q.key === r.key) ? s : { queue: [...s.queue, r].slice(-3) })),
  shift: () => set((s) => ({ queue: s.queue.slice(1) })),
}));

export function playRain(emojis: string[], banner?: Rain["banner"], key = `${emojis.join("")}-${Date.now()}`) {
  useRain.getState().push({ key, emojis, banner });
}

export default function SecretFxLayer() {
  const current = useRain((s) => s.queue[0]);
  const shift = useRain((s) => s.shift);
  useEffect(() => {
    if (!current) return;
    const t = setTimeout(shift, current.banner ? 4200 : 3000);
    return () => clearTimeout(t);
  }, [current, shift]);
  return (
    <div className="pointer-events-none fixed inset-0 z-[380] overflow-hidden">
      <AnimatePresence>{current && <RainView key={current.key} rain={current} />}</AnimatePresence>
    </div>
  );
}

function RainView({ rain }: { rain: Rain }) {
  const reduce = useReducedMotion();
  const drops = useMemo(() => Array.from({ length: 34 }, (_, i) => ({
    i, left: (i * 2.9 + (i % 5) * 11) % 100, delay: (i % 11) * 0.11, dur: 1.8 + (i % 6) * 0.25, size: 20 + ((i * 7) % 18), rot: ((i * 61) % 360) - 180,
  })), []);
  return (
    <motion.div className="absolute inset-0" initial={{ opacity: 1 }} exit={{ opacity: 0 }}>
      {!reduce && drops.map((d) => (
        <motion.span key={d.i} className="absolute top-0" style={{ left: `${d.left}%`, fontSize: d.size }}
          initial={{ y: -50, opacity: 0, rotate: 0 }} animate={{ y: "105vh", opacity: [0, 1, 1, 0.8], rotate: d.rot }}
          transition={{ duration: d.dur, delay: d.delay, ease: "easeIn" }}>
          {rain.emojis[d.i % rain.emojis.length]}
        </motion.span>
      ))}
      {rain.banner && (
        <motion.div className="absolute inset-x-0 top-[30%] flex justify-center px-6" role="status"
          initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ type: "spring", stiffness: 220, damping: 16 }}>
          <div className="rounded-3xl border border-gold/50 bg-black/80 px-6 py-4 text-center shadow-[0_0_60px_rgba(212,168,67,0.35)] backdrop-blur-md">
            <p className="font-cinzel text-2xl font-bold text-gold sm:text-3xl">{rain.banner.title}</p>
            {rain.banner.subtitle && <p className="mt-1 font-noto text-sm text-white/85">{rain.banner.subtitle}</p>}
          </div>
        </motion.div>
      )}
    </motion.div>
  );
}

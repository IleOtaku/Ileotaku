"use client";

import type { CSSProperties, ReactNode } from "react";
import type { AuraEffect, FlairRecord } from "@/lib/oba";

const PARTICLES: Record<AuraEffect, { glyph: string[]; count: number; motion: "orbit" | "rise" | "flicker" | "none" }> = {
  halo: { glyph: ["✦"], count: 2, motion: "orbit" },
  embers: { glyph: ["•", "✦", "•"], count: 6, motion: "rise" },
  petals: { glyph: ["🌸", "🌸", "✿"], count: 4, motion: "orbit" },
  lightning: { glyph: ["⚡"], count: 3, motion: "flicker" },
  stars: { glyph: ["✦", "★", "✧"], count: 5, motion: "orbit" },
  kente: { glyph: ["👑"], count: 1, motion: "none" },
};

/**
 * The aura around an Oba member's avatar: a turning ring in their accent colour plus particles
 * (orbiting petals, rising embers, flickering lightning...). Tiny avatars get the ring only.
 * Pure CSS (app/globals.css .oba-aura*), so a list of a hundred avatars stays cheap, and it stops
 * moving for people who ask for reduced motion.
 */
export function AuraFrame({ flair, size, children }: { flair: Pick<FlairRecord, "aura" | "accent">; size: number; children: ReactNode }) {
  const spec = PARTICLES[flair.aura] ?? PARTICLES.halo;
  const showParticles = size >= 28;
  return (
    <span
      className={`oba-aura oba-aura-${flair.aura}`}
      style={{ "--oba-accent": flair.accent, "--oba-size": `${size}px`, width: size, height: size } as CSSProperties}
    >
      {children}
      {showParticles && Array.from({ length: spec.count }, (_, i) => (
        <span
          key={i}
          aria-hidden
          className={`oba-particle oba-particle-${spec.motion}`}
          style={{ "--i": i, "--n": spec.count } as CSSProperties}
        >
          {spec.glyph[i % spec.glyph.length]}
        </span>
      ))}
    </span>
  );
}

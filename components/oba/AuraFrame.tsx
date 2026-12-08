"use client";

import type { CSSProperties, ReactNode } from "react";
import type { AuraEffect } from "@/lib/oba";
import type { PackAuraItem } from "@/lib/packs";
import { useFlair } from "@/lib/flairClient";

const PARTICLES: Record<AuraEffect, { glyph: string[]; count: number; motion: "orbit" | "rise" | "flicker" | "none" }> = {
  halo: { glyph: ["✦"], count: 2, motion: "orbit" },
  embers: { glyph: ["•", "✦", "•"], count: 6, motion: "rise" },
  petals: { glyph: ["🌸", "🌸", "✿"], count: 4, motion: "orbit" },
  lightning: { glyph: ["⚡"], count: 3, motion: "flicker" },
  stars: { glyph: ["✦", "★", "✧"], count: 5, motion: "orbit" },
  kente: { glyph: ["👑"], count: 1, motion: "none" },
};

/**
 * The aura around an avatar: a turning ring plus particles (orbiting petals, rising embers, falling
 * snow...). Either an Oba member's chosen aura or a pack's (`packAura` wins). Tiny avatars get the
 * ring only. Pure CSS (app/globals.css .oba-aura* / .pack-aura*), so a list of a hundred avatars
 * stays cheap, and it stops moving for people who ask for reduced motion.
 */
export function AuraFrame({ flair, size, storyRing = false, children }: {
  flair: { aura: AuraEffect; accent: string; packAura?: PackAuraItem };
  size: number;
  /** Draw the gold "has a story" ring just outside the aura. */
  storyRing?: boolean;
  children: ReactNode;
}) {
  const pack = flair.packAura;
  const spec = pack
    ? { glyph: pack.particles, count: pack.motion === "snow" ? 6 : Math.max(3, pack.particles.length + 1), motion: pack.motion }
    : PARTICLES[flair.aura] ?? PARTICLES.halo;
  const showParticles = size >= 28;
  const accent = pack ? pack.ring[0] : flair.accent;
  return (
    <span
      className={`${pack ? `oba-aura pack-aura pack-aura-${pack.motion}` : `oba-aura oba-aura-${flair.aura}`}${storyRing ? " oba-aura-story" : ""}`}
      style={{
        "--oba-accent": accent, "--oba-size": `${size}px`, width: size, height: size,
        ...(pack ? { "--r1": pack.ring[0], "--r2": pack.ring[1] ?? pack.ring[0] } : {}),
      } as CSSProperties}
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

/**
 * For avatars that aren't the shared <Avatar> (your own profile header): the aura on its own,
 * placed behind the picture. Renders nothing for people without one.
 */
export function AuraBehind({ uid, size, className = "" }: { uid: string | null | undefined; size: number; className?: string }) {
  const flair = useFlair(uid);
  if (!flair?.auraOn) return null;
  return (
    <span aria-hidden className={`pointer-events-none absolute left-0 top-0 -z-10 ${className}`}>
      <AuraFrame flair={flair} size={size}><span className="block rounded-full" style={{ width: size, height: size }} /></AuraFrame>
    </span>
  );
}

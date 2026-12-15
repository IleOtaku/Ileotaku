"use client";

import type { CSSProperties, ReactNode } from "react";
import { Crown } from "lucide-react";
import { Tooltip } from "@/components/ui/Tooltip";
import { useFlair } from "@/lib/flairClient";
import type { NameEffect } from "@/lib/oba";
import type { PackNameItem } from "@/lib/packs";
import { cn } from "@/lib/utils";
import { FxSprite } from "./FxSprite";

/**
 * A display name that glows: an Oba member's chosen effect (lib/oba.ts NAME_EFFECTS) or a pack's
 * name effect (lib/packs.ts), followed by the Oba crown and/or the pack's badge. Everyone else gets
 * the plain name, styled by `className` as before.
 */
export function FlairName({ uid, children, className, crown = true }: {
  uid: string | null | undefined;
  children: ReactNode;
  className?: string;
  crown?: boolean;
}) {
  const flair = useFlair(uid);
  if (!flair?.nameOn) return <span className={className}>{children}</span>;
  return (
    <>
      <StyledName look={flair} className={className}>{children}</StyledName>
      {flair.packName?.badge && <PackBadge item={flair.packName} />}
      {crown && flair.oba && <ObaCrown />}
    </>
  );
}

/** Just the styled text, for previews and the entrance screen. */
export function StyledName({ look, className, children }: {
  look: { name: NameEffect; accent: string; packName?: PackNameItem };
  className?: string;
  children: ReactNode;
}) {
  const pack = look.packName;
  if (pack) {
    const c = pack.colors;
    const vars = { "--c1": c[0], "--c2": c[1] ?? c[0], "--c3": c[2] ?? c[0], "--c4": c[3] ?? c[1] ?? c[0] } as CSSProperties;
    return (
      <span className={cn(className, "pack-name", `pack-name-${pack.style}`)} style={vars} data-text={typeof children === "string" ? children : undefined}>
        {children}
      </span>
    );
  }
  return (
    <span className={cn(className, "oba-name", `oba-name-${look.name}`)} style={{ "--oba-accent": look.accent } as CSSProperties}
      data-text={typeof children === "string" ? children : undefined}>
      {children}
    </span>
  );
}

export function PackBadge({ item }: { item: PackNameItem }) {
  return (
    <Tooltip content={`${item.label} · limited edition`}>
      <span className="pack-badge inline-flex shrink-0 text-[0.95em] leading-none" role="img" aria-label={`${item.label} badge`}>
        <FxSprite token={item.badge} accent={item.colors[0]} second={item.colors[1]} />
      </span>
    </Tooltip>
  );
}

export function ObaCrown({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Tooltip content="Oba">
      <span className="inline-flex shrink-0">
        <Crown className={`${className} oba-crown shrink-0 fill-gold/40 text-gold`} />
      </span>
    </Tooltip>
  );
}

"use client";

import type { CSSProperties, ReactNode } from "react";
import { Crown } from "lucide-react";
import { Tooltip } from "@/components/ui/Tooltip";
import { useFlair } from "@/lib/flairClient";
import { cn } from "@/lib/utils";

/**
 * A display name that glows for Oba members with the effect they picked (lib/oba.ts NAME_EFFECTS),
 * followed by a small crown. Everyone else gets the plain name, styled by `className` as before.
 */
export function FlairName({ uid, children, className, crown = true }: {
  uid: string | null | undefined;
  children: ReactNode;
  className?: string;
  crown?: boolean;
}) {
  const flair = useFlair(uid);
  if (!flair) return <span className={className}>{children}</span>;
  return (
    <>
      <span
        className={cn(className, "oba-name", `oba-name-${flair.name}`)}
        style={{ "--oba-accent": flair.accent } as CSSProperties}
        data-text={typeof children === "string" ? children : undefined}
      >
        {children}
      </span>
      {crown && <ObaCrown />}
    </>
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

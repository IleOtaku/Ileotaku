"use client";

import { Crown, Gem } from "lucide-react";
import { membershipOf } from "@/lib/oba";

/**
 * The membership pill: "Oba" for Oba members (it includes Platinum, so they're never shown as
 * both), "Platinum" for Platinum members, nothing otherwise.
 */
export default function MembershipBadge({
  profile,
  className = "",
  icon = false,
}: {
  profile: { obaUntil?: unknown; isPlatinum?: unknown } | null | undefined;
  className?: string;
  icon?: boolean;
}) {
  const tier = membershipOf(profile);
  if (tier === "oba") {
    return (
      <span className={`badge-oba ${className}`} title="Oba (includes everything in Platinum)">
        {icon && <Crown className="h-3 w-3" />} Oba
      </span>
    );
  }
  if (tier === "platinum") {
    return <span className={`badge-plat ${className}`}>{icon && <Gem className="h-3 w-3" />} Platinum</span>;
  }
  return null;
}

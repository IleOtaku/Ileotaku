"use client";

import SponsoredAd from "./SponsoredAd";
import { useAuth } from "@/hooks/useAuth";
import { isAdsFree } from "@/lib/ads";
import type { AdPlacement } from "@/lib/adsConfig";

export interface AdSlotProps {
  placement: "between-chapters" | "profile-sidebar" | "home-inline" | "feed-inline";
  /** The page's genres (e.g. the series being read), used for genre-targeted campaigns. */
  genres?: string[];
  className?: string;
}

const PLACEMENT: Record<AdSlotProps["placement"], { id: AdPlacement; variant: "immersive" | "card" | "banner" | "rail" }> = {
  "between-chapters": { id: "reader", variant: "banner" },
  "profile-sidebar": { id: "sidebar", variant: "rail" },
  "home-inline": { id: "home", variant: "card" },
  "feed-inline": { id: "feed", variant: "immersive" },
};

/**
 * One ad placement, served by ÍléOtaku Ads (our own ad system: components/ads/SponsoredAd.tsx,
 * lib/adsConfig.ts). No third-party ad network or script is loaded anywhere.
 * Platinum, Oba and ad-free-window accounts see nothing at all, and nothing renders until auth
 * has resolved so a paying member never sees a flash of an ad.
 */
export default function AdSlot({ placement, genres, className }: AdSlotProps) {
  const { profile, loading } = useAuth();
  if (loading || isAdsFree(profile)) return null;
  const p = PLACEMENT[placement];
  return <SponsoredAd placement={p.id} variant={p.variant} genres={genres} className={className} />;
}

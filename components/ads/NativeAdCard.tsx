"use client";

import Link from "next/link";
import { BadgeCheck } from "lucide-react";
import AdSlot from "./AdSlot";
import { isAdsFree } from "@/lib/ads";
import { useAuth } from "@/hooks/useAuth";

/** Inline, clearly labelled ad card for the home page and the feed, filled by ÍléOtaku Ads
 * (our own ad system). With no paid campaign to show, the card holds an ÍléOtaku house promo,
 * never a fake paid ad. A Platinum/ads-free session receives no advertising content. */
export default function NativeAdCard({ location }: { location: "home" | "feed" }) {
  const { profile, loading } = useAuth();
  if (loading || isAdsFree(profile)) return null;
  const immersive = location === "feed";
  return (
    <section aria-label="Sponsored content" data-ad-placement={location}
      className={immersive
        ? "relative flex h-full min-h-full w-full snap-start snap-always flex-col items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_center,#312118,#090806_75%)] px-4 py-12 text-white"
        : "relative overflow-hidden rounded-3xl border border-gold/20 bg-gradient-to-br from-bg2 via-bg3 to-bg2 p-4 sm:p-6"}>
      <div className={immersive ? "w-full max-w-sm" : "mx-auto w-full max-w-3xl"}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/25 bg-bg/60 px-2.5 py-1 font-noto text-[10px] font-semibold uppercase tracking-widest text-gold">
            <BadgeCheck className="h-3 w-3" /> Advertisement
          </span>
          <Link href="/advertise" className="font-noto text-[11px] text-muted hover:text-text">Advertise on ÍléOtaku</Link>
        </div>
        <AdSlot placement={location === "feed" ? "feed-inline" : "home-inline"} className="min-h-48 w-full" />
        <p className="mt-3 text-center font-noto text-[11px] text-muted">
          Enjoy ÍléOtaku without ads with <Link href="/pricing" className="underline">Platinum</Link>.
        </p>
      </div>
    </section>
  );
}

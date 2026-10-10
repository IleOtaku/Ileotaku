"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { BadgeCheck, Play } from "lucide-react";
import AdSlot from "./AdSlot";
import { isAdsFree } from "@/lib/ads";
import { useAuth } from "@/hooks/useAuth";

/** Wattpad-inspired native advertising: an inline, clearly labeled card.
 * Ad network banners use their configured zone; publisher-owned video
 * creatives can be supplied by environment variable. Without either, the
 * placement presents an ÍléOtaku house promotion, NEVER a fake paid ad.
 * A Platinum/ads-free session receives no advertising content. */
export default function NativeAdCard({ location }: { location: "home" | "feed" }) {
  const { profile, loading } = useAuth();
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoUrl = process.env.NEXT_PUBLIC_VIDEO_AD_URL;
  const destination = process.env.NEXT_PUBLIC_VIDEO_AD_DESTINATION;
  const videoIsValid = !!videoUrl && /^https:\/\//.test(videoUrl);
  const destinationValid = !!destination && (destination.startsWith("/") && !destination.startsWith("//") || /^https:\/\//.test(destination));

  useEffect(() => {
    if (!videoIsValid || loading || isAdsFree(profile)) return;
    const video = videoRef.current;
    if (!video || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      const active = entries[0]?.isIntersecting && document.visibilityState === "visible";
      if (active) void video.play().catch(() => {});
      else video.pause();
    }, { threshold: 0.55 });
    observer.observe(video);
    return () => observer.disconnect();
  }, [videoIsValid, loading, profile]);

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
          <p className="font-noto text-[11px] text-muted">Sponsored / promoted content</p>
        </div>
        {videoIsValid ? (
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-black">
            <video ref={videoRef} src={videoUrl} muted playsInline loop controls preload="metadata"
              className="aspect-video w-full object-contain" aria-label="Promotional video advertisement" />
            <div className="flex flex-wrap items-center justify-between gap-3 p-3">
              <span className="flex items-center gap-2 font-syne text-xs text-text"><Play className="h-4 w-4 text-gold" /> Video promotion</span>
              {destinationValid && <Link href={destination} className="rounded-full bg-clay px-4 py-2 font-noto text-xs font-bold text-ivory hover:bg-clay2">Learn more</Link>}
            </div>
          </div>
        ) : (
          <AdSlot placement={location === "feed" ? "feed-inline" : "home-inline"} className="min-h-48 w-full" />
        )}
        <p className="mt-3 text-center font-noto text-[11px] text-muted">Enjoy ÍléOtaku without ads with Platinum.</p>
      </div>
    </section>
  );
}

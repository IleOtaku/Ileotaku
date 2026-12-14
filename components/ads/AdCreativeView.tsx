"use client";

import type { ReactNode, RefObject } from "react";
import type { AdCreative } from "@/lib/adsConfig";

export type AdVariant = "immersive" | "card" | "banner" | "rail";

/** How an ÍléOtaku Ads creative looks in each placement. Used by live slots (SponsoredAd) and
 * by the advertiser dashboard's preview, so what advertisers see is what runs. */
export default function AdCreativeView({
  creative: c, variant, className = "", onClick, boxRef, campaignId, testId = "sponsored-ad",
}: {
  creative: Omit<AdCreative, "id">;
  variant: AdVariant;
  className?: string;
  onClick?: () => void;
  boxRef?: RefObject<HTMLDivElement | null>;
  campaignId?: string;
  testId?: string;
}) {
  const host = (() => { try { return new URL(c.destinationUrl).hostname.replace(/^www\./, ""); } catch { return ""; } })();
  const link = (children: ReactNode, cls: string) => (
    <a href={c.destinationUrl} target="_blank" rel="sponsored noopener noreferrer" className={cls}
      onClick={onClick} data-testid="sponsored-ad-link">
      {children}
    </a>
  );
  const label = (
    <span className="rounded bg-black/60 px-1.5 py-0.5 font-noto text-[9px] font-semibold uppercase tracking-wide text-ivory/80">Sponsored</span>
  );

  if (variant === "banner") {
    return (
      <div ref={boxRef} data-testid={testId} data-campaign={campaignId}
        className={`relative flex items-center gap-3 overflow-hidden rounded-2xl border border-white/10 bg-bg3 p-2.5 ${className}`}>
        {link(<img src={c.imageUrl} alt="" className="h-full max-h-20 w-20 shrink-0 rounded-xl object-cover" />, "h-full shrink-0")}
        <div className="min-w-0 flex-1">
          <div className="mb-0.5 flex items-center gap-1.5">{label}<span className="truncate font-noto text-[11px] text-muted">{c.brandName}</span></div>
          <p className="truncate font-syne text-sm font-semibold text-text">{c.headline}</p>
          {c.body && <p className="line-clamp-1 font-noto text-xs text-muted">{c.body}</p>}
        </div>
        {link(c.ctaLabel, "shrink-0 rounded-full bg-clay px-3 py-1.5 font-noto text-xs font-bold text-ivory hover:bg-clay2")}
      </div>
    );
  }

  if (variant === "rail") {
    return (
      <div ref={boxRef} data-testid={testId} data-campaign={campaignId}
        className={`relative flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-bg3 ${className}`}>
        <div className="absolute left-2 top-2 z-10">{label}</div>
        {link(<img src={c.imageUrl} alt="" className="aspect-[4/5] w-full object-cover" />, "block")}
        <div className="flex flex-col gap-1 p-2.5">
          <span className="truncate font-noto text-[10px] text-muted">{c.brandName}</span>
          <p className="line-clamp-3 font-syne text-xs font-semibold text-text">{c.headline}</p>
          {link(c.ctaLabel, "mt-1 rounded-full bg-clay px-2 py-1 text-center font-noto text-[11px] font-bold text-ivory hover:bg-clay2")}
        </div>
      </div>
    );
  }

  // card + immersive
  const immersive = variant === "immersive";
  return (
    <div ref={boxRef} data-testid={testId} data-campaign={campaignId}
      className={`relative overflow-hidden rounded-2xl border border-white/10 bg-black ${className}`}>
      <div className="flex items-center justify-between gap-2 bg-bg2/80 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {label}
          <span className="truncate font-syne text-xs font-semibold text-text">{c.brandName}</span>
        </div>
        {host && <span className="truncate font-noto text-[10px] text-muted">{host}</span>}
      </div>
      {link(<img src={c.imageUrl} alt={c.headline} className={`w-full object-cover ${immersive ? "aspect-[4/5]" : "aspect-[1.91/1]"}`} />, "block")}
      <div className="flex items-end justify-between gap-3 bg-bg2 p-3">
        <div className="min-w-0">
          <p className="font-syne text-sm font-semibold text-text">{c.headline}</p>
          {c.body && <p className="mt-0.5 line-clamp-2 font-noto text-xs text-muted">{c.body}</p>}
        </div>
        {link(c.ctaLabel, "shrink-0 rounded-full bg-clay px-4 py-2 font-noto text-xs font-bold text-ivory hover:bg-clay2")}
      </div>
    </div>
  );
}

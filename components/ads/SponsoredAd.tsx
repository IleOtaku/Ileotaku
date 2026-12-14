"use client";

import { useEffect, useRef, useState } from "react";
import HouseAd from "./HouseAd";
import AdCreativeView from "./AdCreativeView";
import { auth } from "@/lib/firebase";
import type { AdPlacement, ServedAd } from "@/lib/adsConfig";

/** Campaigns already shown on this page, so neighbouring slots show different advertisers. */
const shownOnPage = new Set<string>();

async function authHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function sendEvent(token: string, kind: "impression" | "click") {
  void authHeaders().then((headers) =>
    fetch("/api/ads/event", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ token, kind }),
      keepalive: true,
    }).catch(() => {}),
  );
}

/**
 * One ÍléOtaku Ads slot (lib/adsConfig.ts). Asks /api/ads/serve for a paid ad; when none fits it
 * shows an ÍléOtaku house promo instead (never an empty box, never a fake paid ad).
 *
 * An impression is only counted once the ad is viewable by the industry (MRC) standard: at least
 * half of it on screen for one continuous second while the tab is visible. Clicks open the
 * advertiser's link in a new tab with rel="sponsored".
 *
 * Callers must not render this for ad-free accounts (see AdSlot / isAdsFree); the server also
 * refuses to serve them.
 */
export default function SponsoredAd({
  placement, genres = [], variant, className = "",
}: {
  placement: AdPlacement;
  genres?: string[];
  variant: "immersive" | "card" | "banner" | "rail";
  className?: string;
}) {
  const [ad, setAd] = useState<ServedAd | null | undefined>(undefined);
  const boxRef = useRef<HTMLDivElement>(null);
  const genreKey = genres.join("|");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/ads/serve", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await authHeaders()) },
          body: JSON.stringify({ placement, genres: genreKey ? genreKey.split("|") : [], exclude: [...shownOnPage] }),
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as { ad?: ServedAd | null };
        if (cancelled) return;
        if (data.ad) shownOnPage.add(data.ad.campaignId);
        setAd(res.ok ? data.ad ?? null : null);
      } catch {
        if (!cancelled) setAd(null);
      }
    })();
    return () => { cancelled = true; };
  }, [placement, genreKey]);

  // Viewability: ≥50% visible for 1 continuous second, tab in the foreground.
  useEffect(() => {
    const el = boxRef.current;
    if (!ad || !el || typeof IntersectionObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let sent = false;
    const stop = () => { if (timer) { clearTimeout(timer); timer = null; } };
    const observer = new IntersectionObserver((entries) => {
      const visible = (entries[0]?.intersectionRatio ?? 0) >= 0.5 && document.visibilityState === "visible";
      if (visible && !timer && !sent) {
        timer = setTimeout(() => { sent = true; sendEvent(ad.token, "impression"); observer.disconnect(); }, 1000);
      } else if (!visible) stop();
    }, { threshold: [0, 0.5, 1] });
    observer.observe(el);
    const onHide = () => { if (document.visibilityState !== "visible") stop(); };
    document.addEventListener("visibilitychange", onHide);
    return () => { stop(); observer.disconnect(); document.removeEventListener("visibilitychange", onHide); };
  }, [ad]);

  if (ad === undefined) return <div className={`animate-pulse rounded-2xl bg-white/5 ${className}`} aria-hidden />;
  if (ad === null) return <HouseAd linkable className={className} />;

  return (
    <AdCreativeView creative={ad.creative} variant={variant} className={className} boxRef={boxRef}
      campaignId={ad.campaignId} onClick={() => sendEvent(ad.token, "click")} />
  );
}

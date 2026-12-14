"use client";
/* eslint-disable @next/next/no-img-element -- covers are Cloudinary images already sized by URL. */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Loader2, Lock } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { authenticatedJson } from "@/lib/apiClient";
import { canPriceChapters } from "@/lib/chapterPricing";
import { FREE_SHORT_PARTS, MAX_SHORT_PART_PRICE, coinsLabel } from "@/lib/paidMedia";
import { partLabel, seriesPlayerHref } from "@/lib/shortSeries";
import { viewerHeaders } from "@/components/animation/screen/useScreenCatalog";
import UnlockPanel from "@/components/paid/UnlockPanel";
import type { CreatorPost } from "@/types";

/**
 * Paid AI Shorts series parts (docs/paid-episodes.md). Their video is private: outside the series
 * player a paid part shows as a locked cover that opens the series; inside it, the player asks the
 * series API for a signed link, or shows the unlock panel.
 */

function Cover({ post, children, rounded = true }: { post: CreatorPost; children?: ReactNode; rounded?: boolean }) {
  return (
    <div className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-[#060606] ${rounded ? "md:rounded-[27px]" : ""}`}>
      {post.videoCoverUrl && <img src={post.videoCoverUrl} alt="" draggable={false} className="absolute inset-0 h-full w-full scale-105 object-cover opacity-40 blur-sm" />}
      <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/20 to-black/70" />
      <div className="relative flex w-full flex-col items-center px-5 text-center">{children}</div>
    </div>
  );
}

/** A paid part seen anywhere but its series (feed, profile, search): it opens the series. */
export function PaidPartCard({ post, variant }: { post: CreatorPost; variant: "full" | "card" }) {
  const href = post.seriesId ? seriesPlayerHref(post.seriesId, post.seriesPart ?? null) : `/feed/${post.id}`;
  const body = (
    <>
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-gold/15 text-gold"><Lock className="h-5 w-5" /></span>
      <p className="font-syne text-base font-bold text-white">{post.seriesTitle || "Series"}{post.seriesPart ? ` · ${partLabel(post.seriesPart)}` : ""}</p>
      <p className="mt-1 max-w-xs font-noto text-xs text-white/70">A paid part. Watch it in the series.</p>
      <Link href={href} className="btn-primary mt-4 inline-flex">Open series</Link>
    </>
  );
  if (variant === "card") {
    return <div className="aspect-[9/12] w-full overflow-hidden rounded-2xl" data-testid="paid-part-card"><Cover post={post} rounded={false}>{body}</Cover></div>;
  }
  return <div className="h-full w-full" data-testid="paid-part-card"><Cover post={post}>{body}</Cover></div>;
}

type Link_ = { key: string; url: string } | { key: string; error: string };

/** Inside the series player: unlock panel, or the part playing from a signed link. */
export function PaidSeriesPart({ seriesId, post, onUnlocked, render }: {
  seriesId: string;
  post: CreatorPost;
  onUnlocked: () => void;
  render: (playable: CreatorPost) => ReactNode;
}) {
  const locked = post.paidAccess === "locked";
  const [attempt, setAttempt] = useState(0);
  const [link, setLink] = useState<Link_ | null>(null);
  const key = `${post.id}:${post.paidAccess ?? ""}:${attempt}`;

  useEffect(() => {
    if (locked) return;
    let live = true;
    viewerHeaders()
      .then((headers) => fetch(`/api/series/${encodeURIComponent(seriesId)}`, {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "playback", postId: post.id }),
      }))
      .then(async (r) => {
        const body = await r.json().catch(() => ({})) as { url?: string; message?: string };
        if (!live) return;
        if (r.ok && body.url) setLink({ key, url: body.url });
        else if (r.status === 401 || r.status === 402) onUnlocked(); // access changed: reload the series
        else setLink({ key, error: body.message || "This part can't play right now." });
      })
      .catch(() => { if (live) setLink({ key, error: "This part can't play right now." }); });
    return () => { live = false; };
  }, [key, locked, seriesId, post.id, onUnlocked]);

  if (locked) {
    return (
      <Cover post={post}>
        <UnlockPanel
          price={post.paidPrice ?? 0}
          what="part"
          endpoint={`/api/series/${encodeURIComponent(seriesId)}`}
          body={{ action: "unlock", postId: post.id }}
          tone="overlay"
          onUnlocked={onUnlocked}
        />
      </Cover>
    );
  }
  const current = link?.key === key ? link : null;
  if (current && "url" in current) {
    // No downloads, stickers or remixes of a paid part; the signed link plays as the file it is.
    return <>{render({ ...post, videoUrl: current.url, videoResolution: undefined, disableDownloads: true })}</>;
  }
  return (
    <Cover post={post}>
      {current && "error" in current ? (
        <>
          <p className="font-noto text-sm text-white/80">{current.error}</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className="btn-primary mt-3">Try again</button>
        </>
      ) : <Loader2 className="h-8 w-8 animate-spin text-white/70" aria-label="Loading" />}
    </Cover>
  );
}

/** The owner's price control for one part (parts after the first; monetised creators only). */
export function PartPriceButton({ seriesId, postId, part, price, paidMedia, onSaved }: {
  seriesId: string;
  postId: string;
  part: number;
  price: number;
  paidMedia: boolean;
  onSaved: () => void;
}) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(String(price));
  const [saving, setSaving] = useState(false);
  const save = useCallback(async () => {
    const coins = Number(value);
    if (!Number.isInteger(coins) || coins < 0 || coins > MAX_SHORT_PART_PRICE) { toast.error(`Choose 0 to ${MAX_SHORT_PART_PRICE} coins.`); return; }
    if (coins > 0 && !paidMedia && !window.confirm("A paid part plays only inside your series, through private links. It leaves the feed and search, and its public video link stops working. Continue?")) return;
    setSaving(true);
    try {
      await authenticatedJson(`/api/series/${encodeURIComponent(seriesId)}`, { action: "price", postId, coins });
      toast.success(coins > 0 ? `${partLabel(part)} is now ${coinsLabel(coins)}` : `${partLabel(part)} is free`);
      setOpen(false);
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, [value, paidMedia, seriesId, postId, part, onSaved]);

  if (part <= FREE_SHORT_PARTS || !canPriceChapters(profile)) return null;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} data-testid="part-price-button"
        className="shrink-0 rounded-full border border-white/15 px-2 py-0.5 font-noto text-[11px] text-white/80 hover:border-gold/50 hover:text-gold">
        {price > 0 ? coinsLabel(price) : "Set price"}
      </button>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-1" data-testid="part-price-editor">
      <input type="number" min={0} max={MAX_SHORT_PART_PRICE} step={1} value={value} onChange={(e) => setValue(e.target.value)}
        aria-label={`Price for ${partLabel(part)} in coins`} className="w-14 rounded-md border border-white/15 bg-black/40 px-1.5 py-0.5 font-noto text-xs text-white" />
      <button type="button" disabled={saving} onClick={() => void save()} className="rounded-md bg-gold px-2 py-0.5 font-syne text-[11px] font-bold text-bg">{saving ? "…" : "Save"}</button>
      <button type="button" onClick={() => setOpen(false)} className="px-1 font-noto text-[11px] text-white/60">Cancel</button>
    </span>
  );
}

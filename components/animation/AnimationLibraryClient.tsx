"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { AnimationSeries } from "@/lib/animationCatalog";

export default function AnimationLibraryClient() {
  const [items, setItems] = useState<AnimationSeries[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    fetch("/api/animation", { cache: "no-store" })
      .then(async r => { if (!r.ok) throw new Error("Animation catalog is unavailable."); return r.json(); })
      .then((d: { series: AnimationSeries[] }) => { if (active) setItems(d.series); })
      .catch(e => { if (active) setError(String(e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return <div className="mx-auto min-h-screen max-w-6xl px-4 py-12 sm:px-6">
    <div className="mb-8 space-y-3">
      <p className="font-syne text-xs uppercase tracking-[.2em] text-clay2">ÍléOtaku Screen</p>
      <h1 className="font-cinzel text-3xl text-text sm:text-4xl">Animation Library</h1>
      <p className="max-w-2xl font-noto text-sm text-muted">Independent animation, licensed open films and creator-made series. Every episode has been reviewed for publication rights.</p>
      <Link href="/creator" className="btn-primary inline-flex">Publish your animation</Link>
    </div>
    {error && <p role="alert" className="rounded-xl border border-clay p-4 font-noto text-sm text-clay2">{error}</p>}
    {loading ? <p className="font-noto text-sm text-muted">Loading the Animation Library…</p>
      : items.length === 0 ? <div className="rounded-2xl border border-bg4 bg-bg2 p-8 font-noto text-sm text-muted">No approved animations yet. Creator submissions and approved open movies will appear here.</div>
      : <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(item => <Link key={item.id} href={`/animation/${encodeURIComponent(item.id)}`}
          className="group overflow-hidden rounded-2xl border border-bg4 bg-bg2 transition hover:border-gold">
          {item.posterUrl ? <img src={item.posterUrl} alt="" loading="lazy" className="aspect-video w-full object-cover" />
            : <div className="flex aspect-video items-center justify-center bg-gradient-to-br from-bg3 via-clay/15 to-bg4 font-cinzel text-3xl text-gold">Í</div>}
          <div className="space-y-2 p-4">
            <h2 className="font-syne text-lg font-semibold text-text group-hover:text-gold">{item.title}</h2>
            <p className="line-clamp-2 font-noto text-xs text-muted">{item.synopsis}</p>
            <p className="font-noto text-xs text-gold">{item.creatorName} · {item.source === "open_license" ? "Free licensed film" : "Independent creator"}</p>
          </div>
        </Link>)}
      </div>}
  </div>;
}

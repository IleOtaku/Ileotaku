"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useUiText } from "@/lib/uiCopy";
import type { AnimationSeries } from "@/lib/animationCatalog";

export default function AnimationLibraryClient() {
  const ui = useUiText();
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
  return <div className="mx-auto min-h-screen w-full min-w-0 max-w-6xl px-3 py-8 sm:px-6 sm:py-12">
    <div className="mb-8 space-y-3">
      <p className="font-syne text-xs uppercase tracking-[.2em] text-clay2">ÍléOtaku Screen</p>
      <h1 className="font-cinzel text-3xl text-text sm:text-4xl">{ui("Animation Library")}</h1>
      <p className="max-w-2xl font-noto text-sm text-muted">Original animation, Creative Commons films and free official anime links. External anime stays on the rightsholder’s channel; availability varies by region.</p>
      <div className="flex flex-wrap gap-3">
        <Link href="/creator" className="btn-primary inline-flex">{ui("Publish your animation")}</Link>
        <a href="https://tmsanime.com/anime-on-tms-official-channel" target="_blank" rel="noopener noreferrer"
           className="rounded-full border border-gold/40 px-4 py-2 font-noto text-sm text-gold hover:bg-gold/10">
          Browse more free anime on TMS ↗
        </a>
      </div>
    </div>
    {error && <p role="alert" className="rounded-xl border border-clay p-4 font-noto text-sm text-clay2">{error}</p>}
    {loading ? <p className="font-noto text-sm text-muted">{ui("Loading the Animation Library…")}</p>
      : items.length === 0 ? <div className="rounded-2xl border border-bg4 bg-bg2 p-8 font-noto text-sm text-muted">No approved animations yet. Creator submissions and approved open movies will appear here.</div>
      : <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(item => <Link key={item.id} href={`/animation/${encodeURIComponent(item.id)}`}
          className="group overflow-hidden rounded-2xl border border-bg4 bg-bg2 transition hover:border-gold">
          {item.posterUrl ? <img src={item.posterUrl} alt="" loading="lazy" className="aspect-video w-full object-cover" />
            : <div className="flex aspect-video items-center justify-center bg-gradient-to-br from-bg3 via-clay/15 to-bg4 font-cinzel text-3xl text-gold">Í</div>}
          <div className="space-y-2 p-4">
            <h2 className="font-syne text-lg font-semibold text-text group-hover:text-gold">{item.title}</h2>
            <p className="line-clamp-2 font-noto text-xs text-muted">{item.synopsis}</p>
            <p className="font-noto text-xs text-gold">{item.creatorName} · {item.source === "official_external" ? "Official free anime · Watch on YouTube" : item.source === "open_license" ? "Creative Commons film / open anime" : "Independent creator"}</p>
          </div>
        </Link>)}
      </div>}
  </div>;
}

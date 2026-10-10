"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";
import type { AnimationSeries, AnimationEpisode } from "@/lib/animationCatalog";
import CinematicPlayer from "./CinematicPlayer";

export default function AnimationDetailClient({ id }: { id: string }) {
  const { user } = useAuth();
  const [series, setSeries] = useState<AnimationSeries | null>(null);
  const [episodes, setEpisodes] = useState<AnimationEpisode[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reporting, setReporting] = useState(false);
  const activeWatch = useRef("");
  const finishedWatch = useRef(new Set<string>());
  useEffect(() => {
    let live = true;
    Promise.all([
      fetch("/api/animation?id=" + encodeURIComponent(id), { cache: "no-store" }),
      fetch("/api/animation/episodes?seriesId=" + encodeURIComponent(id), { cache: "no-store" }),
    ]).then(async ([a,b]) => {
      if (!a.ok || !b.ok) throw new Error("Animation is not available.");
      return Promise.all([a.json(),b.json()]);
    }).then(([a,b]: [{ series: AnimationSeries }, { episodes: AnimationEpisode[] }]) => {
      if (!live) return;
      setSeries(a.series); setEpisodes(b.episodes); setSelected(b.episodes[0]?.id || "");
    }).catch(e => { if (live) setError(String(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [id]);
  async function recordWatch(action: "start" | "complete", episodeId: string) {
    if (!user || series?.source !== "creator") return;
    try {
      const token = await user.getIdToken();
      await fetch("/api/animation/watch", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ seriesId: id, episodeId, action }),
      });
    } catch {
      // Watch analytics must not interrupt video playback.
    }
  }
  function onStartWatch(episodeId: string) {
    if (activeWatch.current === episodeId) return;
    activeWatch.current = episodeId;
    void recordWatch("start", episodeId);
  }
  function onProgressWatch(episodeId: string, seconds: number) {
    if (seconds < 30 || finishedWatch.current.has(episodeId)) return;
    finishedWatch.current.add(episodeId);
    void recordWatch("complete", episodeId);
  }
  async function reportCopyright() {
    if (!user) return toast.error("Sign in to report a copyright violation.");
    const description = window.prompt("Identify the copyrighted work and provide a link to the original rights holder or evidence.");
    if (!description) return;
    setReporting(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/animation/report", { method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ seriesId: id, episodeId: selected, reason: description }),
      });
      if (!res.ok) throw new Error("Report couldn't be submitted.");
      toast.success("Copyright report sent for review.");
    } catch(e) { toast.error(String(e)); }
    finally { setReporting(false); }
  }
  if (loading) return <div className="mx-auto max-w-5xl p-10 font-noto text-muted">Loading animation…</div>;
  if (!series) return <div className="mx-auto max-w-5xl p-10 font-noto text-text">{error || "Animation unavailable."}</div>;
  const episode = episodes.find(x=>x.id===selected);
  return <div className="mx-auto min-h-screen w-full min-w-0 max-w-6xl space-y-5 px-3 py-6 sm:space-y-6 sm:px-6 sm:py-10">
    <Link href="/animation" className="font-noto text-xs text-gold">← Animation Library</Link>
    <h1 className="font-cinzel text-3xl text-text">{series.title}</h1>
    {episode?.videoUrl ? <CinematicPlayer key={episode.id} src={episode.videoUrl}
      poster={episode.posterUrl || series.posterUrl || undefined}
      title={`${series.title} · ${episode.title}`}
      onPlay={() => onStartWatch(episode.id)}
      onTimeUpdate={(seconds) => onProgressWatch(episode.id, seconds)} />
      : episode?.officialUrl ? <div className="flex min-h-52 flex-col items-center justify-center gap-4 rounded-2xl border border-bg4 bg-bg2 p-4 text-center sm:aspect-video sm:p-5">
        <p className="max-w-lg font-noto text-sm text-muted">
          {series.source === "official_external"
            ? "Watch the full episodes on the rightsholder\'s official YouTube channel. Availability depends on YouTube and your region. No episodes are hosted or charged for by ÍléOtaku."
            : "Watch this open-source anime on its creator\'s official site. ÍléOtaku links to the release rather than copying its original soundtrack."}
        </p>
        <a className="btn-primary" href={episode.officialUrl} target="_blank" rel="noopener noreferrer">
          {series.source === "official_external" ? "Open official YouTube playlist ↗" : "Watch on creator&apos;s site ↗"}
        </a>
      </div>
      : <div className="flex aspect-video items-center justify-center rounded-2xl border border-bg4 bg-bg2 font-noto text-muted">No approved episodes yet</div>}
    <p className="font-noto text-sm text-muted">{series.synopsis}</p>
    {episode && <h2 className="font-syne text-xl text-text">
      {episode.externalPlaylist ? episode.title : episode.episodeNumber === 0 ? episode.title : `Ep ${episode.episodeNumber}: ${episode.title}`}
    </h2>}
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
      <section className="space-y-2">
        <h3 className="font-syne font-semibold text-text">{series.source === "official_external" ? "Official watch links" : `Episodes (${episodes.length})`}</h3>
        {episodes.map(item => <button key={item.id} type="button" onClick={() => setSelected(item.id)}
          className={`block w-full rounded-xl border p-4 text-left font-noto text-sm ${item.id===selected?"border-gold bg-gold/10 text-text":"border-bg4 bg-bg2 text-muted hover:border-gold"}`}>
          {item.externalPlaylist || item.episodeNumber === 0 ? "" : item.episodeNumber + ". "}{item.title} <span className="float-right text-xs text-gold">{item.externalPlaylist ? "YouTube ↗" : "Free"}</span>
        </button>)}
      </section>
      <aside className="space-y-3 rounded-2xl border border-bg4 bg-bg2 p-4">
        <h3 className="font-syne text-sm font-semibold text-text">Rights & credits</h3>
        <p className="font-noto text-xs text-muted">By {series.creatorName}</p>
        <p className="font-noto text-xs text-muted">{series.attribution || "Original creator-owned animation"}</p>
        <p className="font-noto text-xs text-muted">Rights: {series.source === "official_external" ? "External official stream" : series.rightsBasis}{series.license ? " · "+series.license : ""}</p>
        {series.licenseUrl && <a href={series.licenseUrl} className="block text-xs text-gold underline" target="_blank" rel="noopener noreferrer">View license terms</a>}
        {series.rightsEvidenceUrl && <a href={series.rightsEvidenceUrl} className="block text-xs text-gold underline" target="_blank" rel="noopener noreferrer">Original source / permission evidence</a>}
        <button type="button" onClick={() => void reportCopyright()} disabled={reporting} className="rounded-xl border border-clay/30 p-2 text-left font-noto text-xs text-clay2">
          {reporting ? "Submitting…" : "Report copyright infringement"}
        </button>
        <p className="font-noto text-[11px] text-muted">Downloading and screen recording cannot be completely prevented by a browser. Please respect the creators.</p>
      </aside>
    </div>
  </div>;
}

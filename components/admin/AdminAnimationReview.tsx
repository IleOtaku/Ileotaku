"use client";
import { useEffect, useMemo, useState } from "react";
import { MATURITY_LABEL, MATURITY_LEVELS, animationMaturity, type Maturity } from "@/lib/contentRatings";
import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";
import type { AnimationSeries, AnimationEpisode } from "@/lib/animationCatalog";
import { matchesAdminSearch } from "@/lib/adminSearch";
import AdminSearchField from "./AdminSearchField";

export default function AdminAnimationReview() {
  const { user } = useAuth();
  const [series, setSeries] = useState<AnimationSeries[]>([]);
  const [episodes, setEpisodes] = useState<AnimationEpisode[]>([]);
  const [reports, setReports] = useState<Array<{id:string;seriesId:string;episodeId:string;reason:string;reporterUid:string}>>([]);
  const [ratings, setRatings] = useState<Record<string, Maturity>>({});
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");
  async function api<T>(path: string, init?: RequestInit) {
    if (!user) throw new Error("Admin sign-in required.");
    const token = await user.getIdToken();
    const res = await fetch(path, { ...init, cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) } });
    const data = await res.json().catch(() => ({})) as T & { message?: string };
    if (!res.ok) throw new Error(data.message || "Moderation failed.");
    return data;
  }
  async function refresh() {
    try {
      const [result, complaints] = await Promise.all([api<{ series: AnimationSeries[]; episodes: AnimationEpisode[] }>("/api/animation/review"), api<{ reports: Array<{id:string;seriesId:string;episodeId:string;reason:string;reporterUid:string}> }>("/api/animation/report")]);
      setSeries(result.series); setEpisodes(result.episodes); setReports(complaints.reports);
    } catch (error) { toast.error(String(error)); }
  }
  useEffect(() => { if (user) void refresh(); }, [user]); // eslint-disable-line react-hooks/exhaustive-deps
  async function closeReport(id: string, status: "resolved" | "dismissed") {
    if (!window.confirm("Record this copyright complaint as " + status + "?")) return;
    setBusy(id);
    try {
      await api("/api/animation/report", {
        method: "PATCH", body: JSON.stringify({ id, status, note }),
      });
      toast.success("Report " + status + "."); setNote(""); await refresh();
    } catch (error) { toast.error(String(error)); }
    finally { setBusy(""); }
  }

  async function decide(kind: "series" | "episode", seriesId: string, action: "approve" | "reject" | "remove", episodeId?: string, maturity?: Maturity) {
    if (!window.confirm(`Are you sure you want to ${action} this ${kind}? Rights evidence must be verified independently.`)) return;
    const key = kind + seriesId + (episodeId || "");
    setBusy(key);
    try {
      await api("/api/animation/review", { method: "POST", body: JSON.stringify({ kind, action, seriesId, episodeId, reason: note, ...(maturity ? { maturity } : {}) }) });
      toast.success("Moderation recorded."); setNote(""); await refresh();
    } catch (error) { toast.error(String(error)); }
    finally { setBusy(""); }
  }
  const filteredSeries = useMemo(() => series.filter(s =>
    matchesAdminSearch(search, s.title, s.synopsis, s.creatorName, s.authorId,
      s.id, s.rightsBasis, s.attribution),
  ), [search, series]);
  const filteredEpisodes = useMemo(() => episodes.filter(e =>
    matchesAdminSearch(search, e.title, e.seriesTitle, e.seriesId, e.id,
      e.authorId, e.episodeNumber, e.attribution),
  ), [search, episodes]);
  const filteredReports = useMemo(() => reports.filter(r =>
    matchesAdminSearch(search, r.seriesId, r.episodeId, r.id, r.reason, r.reporterUid),
  ), [search, reports]);
  const total = series.length + episodes.length + reports.length;
  const matching = filteredSeries.length + filteredEpisodes.length + filteredReports.length;
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-gold/20 bg-bg2 p-5">
        <h2 className="font-cinzel text-xl text-text">Animation & Copyright Review</h2>
        <p className="mt-2 font-noto text-sm text-muted">Nothing goes public without moderator approval. Inspect the video, rights evidence, soundtrack, credits and external sources. A user&apos;s checkbox is not evidence of distribution rights.</p>
        <button onClick={() => void refresh()} type="button" className="btn-ghost mt-3">Refresh queue</button>
        <label className="mt-4 block font-noto text-xs text-muted">Review decision note
          <textarea className="input-base mt-2 min-h-20 w-full" value={note} onChange={e => setNote(e.target.value)} placeholder="Reason for rejection, or license checks completed…" />
        </label>
      </section>
      <AdminSearchField label="Search animation moderation" placeholder="Search series, episode, creator, report or ID…"
        value={search} onChange={setSearch} matches={matching} total={total} />
      {search.trim() && matching === 0 && total > 0 && (
        <div className="rounded-xl border border-bg4 bg-bg2 p-4 text-center">
          <p className="font-noto text-sm text-muted">No animation submissions or reports match “{search.trim()}”.</p>
          <button type="button" onClick={() => setSearch("")} className="btn-ghost mt-2 text-sm">Clear search</button>
        </div>
      )}
      <section className="space-y-3">
        <h3 className="font-syne font-semibold text-text">Series awaiting approval ({search.trim() ? `${filteredSeries.length} of ${series.length}` : series.length})</h3>
        {series.length === 0 && <p className="text-sm text-muted">No pending series.</p>}
        {filteredSeries.map(s => <div key={s.id} className="rounded-xl border border-bg4 bg-bg2 p-4">
          <h4 className="font-syne font-semibold text-text">{s.title}</h4>
          <p className="mt-2 whitespace-pre-wrap font-noto text-sm text-muted">{s.synopsis}</p>
          <p className="mt-2 text-xs text-gold">Creator: {s.creatorName} · Rights claim: {s.rightsBasis}</p>
          <p className="mt-2 text-xs text-muted">Attribution: {s.attribution || "Not supplied"}</p>
          <label className="mt-3 flex items-center gap-2 font-noto text-xs text-muted">Age rating
            <select className="input-base w-auto py-1 text-xs" value={ratings[s.id] ?? animationMaturity(s)}
              onChange={(e) => setRatings((r) => ({ ...r, [s.id]: e.target.value as Maturity }))}>
              {MATURITY_LEVELS.map((m) => <option key={m} value={m}>{MATURITY_LABEL[m]}</option>)}
            </select>
            <span>Creator chose {MATURITY_LABEL[animationMaturity(s)]}. Your choice is locked on approval.</span>
          </label>
          <a href={s.rightsEvidenceUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs text-clay2 underline">Inspect rights evidence</a>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={!!busy} onClick={() => void decide("series", s.id, "approve", undefined, ratings[s.id] ?? animationMaturity(s))}>Approve series</button>
            <button type="button" className="btn-ghost" disabled={!!busy} onClick={() => void decide("series", s.id, "reject")}>Reject</button>
          </div>
        </div>)}
      </section>
      <section className="space-y-3">
        <h3 className="font-syne font-semibold text-text">Episodes awaiting approval ({search.trim() ? `${filteredEpisodes.length} of ${episodes.length}` : episodes.length})</h3>
        {episodes.length === 0 && <p className="text-sm text-muted">No pending episodes.</p>}
        {filteredEpisodes.map(e => <div key={e.id} className="rounded-xl border border-bg4 bg-bg2 p-4">
          <h4 className="font-syne font-semibold text-text">Ep {e.episodeNumber} · {e.title}</h4>
          <p className="my-2 font-noto text-xs text-muted">Series: {e.seriesTitle || e.seriesId} · Submitted creator: {e.authorId}</p>
          <video src={e.videoUrl} className="aspect-video w-full max-w-2xl rounded-xl bg-black" controls preload="metadata" />
          {e.rightsEvidenceUrl && <a href={e.rightsEvidenceUrl} target="_blank" rel="noopener noreferrer" className="mt-2 block text-xs text-clay2 underline">Rights evidence</a>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={!!busy}
              onClick={() => void decide("episode", e.seriesId, "approve", e.id)}>Approve episode</button>
            <button type="button" className="btn-ghost" disabled={!!busy}
              onClick={() => void decide("episode", e.seriesId, "reject", e.id)}>Reject</button>
          </div>
        </div>)}
      </section>
      <section className="space-y-3">
        <h3 className="font-syne font-semibold text-text">Copyright complaints ({search.trim() ? `${filteredReports.length} of ${reports.length}` : reports.length})</h3>
        {reports.length === 0 && <p className="font-noto text-xs text-muted">No pending reports.</p>}
        {filteredReports.map(r => <div key={r.id} className="rounded-xl border border-clay/40 bg-bg2 p-4">
          <p className="font-noto text-xs text-text">Series: {r.seriesId}{r.episodeId ? " · Episode " + r.episodeId : ""}</p>
          <p className="mt-2 whitespace-pre-wrap font-noto text-sm text-muted">{r.reason}</p>
          <p className="mt-1 font-noto text-xs text-muted">Reporter: {r.reporterUid}</p>
          <button type="button" disabled={!!busy} className="mt-3 rounded-xl border border-clay/50 p-2 font-noto text-xs text-clay2"
            onClick={() => void decide(r.episodeId ? "episode" : "series", r.seriesId, "remove", r.episodeId || undefined)}>
            Take down reported {r.episodeId ? "episode" : "series"}
          </button>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={!!busy} onClick={() => void closeReport(r.id, "resolved")}
              className="rounded-lg border border-bg4 px-3 py-2 font-noto text-xs text-text">Mark resolved</button>
            <button type="button" disabled={!!busy} onClick={() => void closeReport(r.id, "dismissed")}
              className="rounded-lg border border-bg4 px-3 py-2 font-noto text-xs text-muted">Dismiss invalid report</button>
          </div>
        </div>)}
      </section>
      <p className="font-noto text-xs text-muted">For suspected piracy: reject immediately, preserve audit evidence, and suspend repeat offenders through the Users/Reports tab. Video hosting is not DRM and cannot technically prevent screen recording.</p>
    </div>
  );
}

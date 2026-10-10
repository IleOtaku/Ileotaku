"use client";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";
import { uploadVideo } from "@/lib/cloudinary";
import type { AnimationSeries, AnimationEpisode } from "@/lib/animationCatalog";

type Draft = { title: string; synopsis: string; rightsBasis: string; rightsEvidenceUrl: string; attribution: string; license: string; licenseUrl: string };
const EMPTY: Draft = { title: "", synopsis: "", rightsBasis: "original", rightsEvidenceUrl: "", attribution: "", license: "", licenseUrl: "" };

export default function AnimationStudio() {
  const { user } = useAuth();
  const [series, setSeries] = useState<AnimationSeries[]>([]);
  const [selected, setSelected] = useState("");
  const [episodes, setEpisodes] = useState<AnimationEpisode[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [rightsAccepted, setRightsAccepted] = useState(false);
  const [episodeTitle, setEpisodeTitle] = useState("");
  const [episodeNumber, setEpisodeNumber] = useState(1);
  const [file, setFile] = useState<File | null>(null);
  const [duration, setDuration] = useState(0);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);

  async function api<T>(path: string, init?: RequestInit): Promise<T> {
    if (!user) throw new Error("Sign in to use Creator Studio.");
    const token = await user.getIdToken();
    const res = await fetch(path, {
      ...init,
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    });
    const result = await res.json().catch(() => ({})) as T & { message?: string };
    if (!res.ok) throw new Error(result.message || "Request failed. Please retry.");
    return result;
  }
  async function refresh() {
    if (!user) return;
    try {
      const data = await api<{ series: AnimationSeries[] }>("/api/animation?mine=1");
      setSeries(data.series);
    } catch (error) { toast.error(String(error)); }
  }
  useEffect(() => { if (user) void refresh(); }, [user]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!selected || !user) return;
    let active = true;
    api<{ episodes: AnimationEpisode[] }>("/api/animation/episodes?seriesId=" + encodeURIComponent(selected) + "&mine=1")
      .then(data => { if (active) setEpisodes(data.episodes); })
      .catch(error => { if (active) toast.error(String(error)); });
    return () => { active = false; };
  }, [selected, user]); // eslint-disable-line react-hooks/exhaustive-deps

  async function createSeries(e: React.FormEvent) {
    e.preventDefault();
    if (!rightsAccepted) return toast.error("Rights confirmation is mandatory.");
    setBusy(true);
    try {
      const result = await api<{ id: string }>("/api/animation", {
        method: "POST", body: JSON.stringify({ ...draft, rightsAccepted }),
      });
      toast.success("Animation submitted for admin review.");
      setDraft(EMPTY); setRightsAccepted(false); setSelected(result.id); await refresh();
    } catch (error) { toast.error(String(error)); }
    finally { setBusy(false); }
  }
  async function submitEpisode(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !selected || !rightsAccepted) return toast.error("Select a video and confirm ownership.");
    if (!["video/mp4", "video/webm", "video/quicktime"].includes(file.type) || file.size > 500 * 1024 * 1024)
      return toast.error("Use an MP4, WebM or MOV under 500 MB.");
    setBusy(true);
    try {
      const uploaded = await uploadVideo(file, `animations/${user?.uid}/${selected}`, setProgress);
      await api("/api/animation/episodes", {
        method: "POST", body: JSON.stringify({
          seriesId: selected, title: episodeTitle, episodeNumber,
          videoUrl: uploaded.secureUrl, publicId: uploaded.publicId,
          durationSeconds: duration, rightsAccepted,
        }),
      });
      toast.success("Episode sent to admin review. It is not public yet.");
      setEpisodeTitle(""); setFile(null); setProgress(0); setRightsAccepted(false);
      const data = await api<{ episodes: AnimationEpisode[] }>("/api/animation/episodes?seriesId=" + selected + "&mine=1");
      setEpisodes(data.episodes);
    } catch (error) { toast.error(String(error)); }
    finally { setBusy(false); }
  }
  const field = (label: string, value: keyof Draft, required = false) => (
    <label className="flex flex-col gap-1.5 font-noto text-xs text-muted" key={value}>
      {label}
      <input className="input-base" value={draft[value]} required={required} maxLength={value === "synopsis" ? 3000 : 1000}
        onChange={e => setDraft(d => ({ ...d, [value]: e.target.value }))} />
    </label>
  );
  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-gold/25 bg-bg2 p-5">
        <h2 className="font-cinzel text-xl text-text">Animation Studio</h2>
        <p className="mt-2 font-noto text-sm text-muted">Publish your own animated films or episode series. Every series and episode is reviewed before appearing in the Animation Library. No copyrighted third-party anime without documented distribution rights.</p>
      </section>
      <form onSubmit={createSeries} className="space-y-3 rounded-2xl border border-bg4 bg-bg2 p-5">
        <h3 className="font-syne font-semibold text-text">Submit a new animation series</h3>
        {field("Series title", "title", true)}
        <label className="block font-noto text-xs text-muted">Synopsis
          <textarea className="input-base mt-1.5 min-h-24 w-full" minLength={20} maxLength={3000}
            value={draft.synopsis} onChange={e => setDraft(d => ({ ...d, synopsis: e.target.value }))} required />
        </label>
        <label className="block font-noto text-xs text-muted">Your distribution rights
          <select className="input-base mt-1.5 w-full" value={draft.rightsBasis}
            onChange={e => setDraft(d => ({ ...d, rightsBasis: e.target.value }))}>
            <option value="original">I created and own the animation, music and voices</option>
            <option value="licensed">I have written distribution permission</option>
            <option value="cc-by">CC BY (commercial reuse permitted)</option>
            <option value="cc-by-sa">CC BY-SA (commercial reuse permitted with share-alike)</option>
            <option value="public-domain">Verified public domain</option>
          </select>
        </label>
        {field("Rights evidence link (HTTPS)", "rightsEvidenceUrl", true)}
        {field("Credits / attribution", "attribution")}
        {field("License name (if applicable)", "license")}
        {field("License URL (if applicable)", "licenseUrl")}
        <label className="flex gap-2 font-noto text-xs text-muted">
          <input type="checkbox" checked={rightsAccepted} onChange={e => setRightsAccepted(e.target.checked)} />
          I am authorized to distribute every visual, voice, soundtrack and other element. I understand uploads can be removed and my account sanctioned if this is false.
        </label>
        <button className="btn-primary" disabled={busy || !rightsAccepted}>{busy ? "Submitting…" : "Submit series for review"}</button>
      </form>
      <section className="space-y-4 rounded-2xl border border-bg4 bg-bg2 p-5">
        <h3 className="font-syne font-semibold text-text">My animation series</h3>
        <select className="input-base w-full" value={selected} onChange={e => { setSelected(e.target.value); setEpisodes([]); }}>
          <option value="">Select a series to upload episodes</option>
          {series.map(s => <option key={s.id} value={s.id}>{s.title} ({s.status})</option>)}
        </select>
        {selected && <>
          <p className="font-noto text-xs text-muted">Upload videos for review. Episodes remain private until approved. The upload verifier requires Cloudinary API credentials on Vercel.</p>
          <form onSubmit={submitEpisode} className="space-y-3">
            <input className="input-base w-full" value={episodeTitle} minLength={2} maxLength={160} placeholder="Episode title" required
              onChange={e => setEpisodeTitle(e.target.value)} />
            <label className="block font-noto text-xs text-muted">Episode number
              <input type="number" className="input-base mt-1.5 w-full" min={1} max={10000} value={episodeNumber}
                onChange={e => setEpisodeNumber(Number(e.target.value))} required />
            </label>
            <input type="file" accept="video/mp4,video/webm,video/quicktime" className="block w-full font-noto text-xs text-muted"
              onChange={e => {
                const next = e.target.files?.[0] || null;
                setFile(next); setDuration(0);
                if (next) {
                  const local = URL.createObjectURL(next);
                  const v = document.createElement("video");
                  v.preload = "metadata"; v.onloadedmetadata = () => { setDuration(Number.isFinite(v.duration) ? v.duration : 0); URL.revokeObjectURL(local); };
                  v.onerror = () => URL.revokeObjectURL(local); v.src = local;
                }
              }} required />
            {busy && <p className="font-noto text-xs text-gold">Uploading… {progress}%</p>}
            <label className="flex gap-2 font-noto text-xs text-muted">
              <input type="checkbox" checked={rightsAccepted} onChange={e => setRightsAccepted(e.target.checked)}/>
              I own or have written permission for the complete episode, including soundtrack and voices.
            </label>
            <button className="btn-primary" disabled={!rightsAccepted || busy || !file}>{busy ? "Verifying…" : "Submit episode for review"}</button>
          </form>
          <div className="space-y-2">
            {episodes.map(e => <div key={e.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-bg3 p-3 font-noto text-sm text-text">
              <span>Ep {e.episodeNumber}: {e.title}</span>
              <span className="text-gold">{e.status}</span>
              {e.reviewNote && <p className="w-full text-xs text-muted">Admin: {e.reviewNote}</p>}
            </div>)}
          </div>
        </>}
      </section>
      <p className="font-noto text-xs text-muted">Initial animation viewing is free. Paid episodes and creator revenue integration require authenticated signed video delivery and a rights-verified monetization ledger, not a fake paywall over public media URLs.</p>
    </div>
  );
}

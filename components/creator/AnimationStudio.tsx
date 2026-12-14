"use client";
/* eslint-disable @next/next/no-img-element -- artwork and stills come from Cloudinary/Commons already sized by URL transforms; re-optimising them through next/image would double the image bill. */
import { MATURITY_HELP, MATURITY_LABEL, MATURITY_LEVELS, animationMaturity, authorMayRate, maturityRank, type Maturity } from "@/lib/contentRatings";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";
import { canPriceChapters } from "@/lib/chapterPricing";
import { FREE_EPISODES, MAX_EPISODE_PRICE, coinsLabel } from "@/lib/paidMedia";
import { uploadAnyFile, uploadImage, uploadVideo } from "@/lib/cloudinary";
import {
  ANIMATION_GENRES, SUBTITLE_LANGUAGES,
  type AnimationEpisode, type AnimationSeries, type SubtitleTrack,
} from "@/lib/animationCatalog";

type Draft = {
  title: string; synopsis: string; rightsBasis: string; rightsEvidenceUrl: string; attribution: string; license: string; licenseUrl: string;
  genres: string[]; maturity: Maturity; audioLanguage: string;
};
const EMPTY: Draft = {
  title: "", synopsis: "", rightsBasis: "original", rightsEvidenceUrl: "", attribution: "", license: "", licenseUrl: "",
  genres: [], maturity: "general", audioLanguage: "",
};

/** "1:30" / "90" / "1:02:03" → seconds; "" → null. */
export function parseClock(value: string): number | null {
  const v = value.trim();
  if (!v) return null;
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(v)) return NaN;
  return v.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
}
function formatClock(seconds?: number): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
/** SubRip → WebVTT, so creators can bring either. */
export function srtToVtt(text: string): string {
  const body = text.replace(/\r/g, "").replace(/^﻿/, "").trim();
  if (body.startsWith("WEBVTT")) return body + "\n";
  return "WEBVTT\n\n" + body.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2") + "\n";
}

function GenrePicker({ value, onChange }: { value: string[]; onChange: (g: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {ANIMATION_GENRES.map((g) => {
        const on = value.includes(g);
        return (
          <button key={g} type="button" onClick={() => onChange(on ? value.filter((x) => x !== g) : value.length >= 4 ? value : [...value, g])}
            className={`rounded-full px-3 py-1 font-noto text-xs ${on ? "bg-gold text-bg" : "bg-bg3 text-muted hover:text-text"}`}>
            {g}
          </button>
        );
      })}
    </div>
  );
}

export default function AnimationStudio() {
  const { user, profile } = useAuth();
  const [series, setSeries] = useState<AnimationSeries[]>([]);
  const [selected, setSelected] = useState("");
  const [episodes, setEpisodes] = useState<AnimationEpisode[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [rightsAccepted, setRightsAccepted] = useState(false);
  const [episodeTitle, setEpisodeTitle] = useState("");
  const [episodeSynopsis, setEpisodeSynopsis] = useState("");
  const [episodeNumber, setEpisodeNumber] = useState(1);
  const [introStart, setIntroStart] = useState("");
  const [introEnd, setIntroEnd] = useState("");
  const [creditsStart, setCreditsStart] = useState("");
  const [subs, setSubs] = useState<SubtitleTrack[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [duration, setDuration] = useState(0);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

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
  async function loadEpisodes(seriesId: string) {
    const data = await api<{ episodes: AnimationEpisode[] }>("/api/animation/episodes?seriesId=" + encodeURIComponent(seriesId) + "&mine=1");
    setEpisodes(data.episodes);
    setEpisodeNumber(Math.max(0, ...data.episodes.map((e) => e.episodeNumber)) + 1);
  }
  useEffect(() => { if (user) void refresh(); }, [user]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!selected || !user) return;
    let active = true;
    api<{ episodes: AnimationEpisode[] }>("/api/animation/episodes?seriesId=" + encodeURIComponent(selected) + "&mine=1")
      .then(data => {
        if (!active) return;
        setEpisodes(data.episodes);
        setEpisodeNumber(Math.max(0, ...data.episodes.map((e) => e.episodeNumber)) + 1);
      })
      .catch(error => { if (active) toast.error(String(error)); });
    return () => { active = false; };
  }, [selected, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = series.find((s) => s.id === selected);

  async function createSeries(e: React.FormEvent) {
    e.preventDefault();
    if (!rightsAccepted) return toast.error("Rights confirmation is mandatory.");
    setBusy(true);
    try {
      const result = await api<{ id: string }>("/api/animation", {
        method: "POST", body: JSON.stringify({ ...draft, rightsAccepted }),
      });
      toast.success("Animation submitted for admin review. Add artwork while you wait.");
      setDraft(EMPTY); setRightsAccepted(false); setSelected(result.id); await refresh();
    } catch (error) { toast.error(String(error)); }
    finally { setBusy(false); }
  }

  async function patchSeries(patch: Record<string, unknown>, ok: string) {
    if (!current) return;
    try {
      await api("/api/animation", { method: "PATCH", body: JSON.stringify({ id: current.id, ...patch }) });
      toast.success(ok);
      await refresh();
    } catch (error) { toast.error(String(error)); }
  }
  async function uploadArt(kind: "posterUrl" | "bannerUrl", art: File | undefined) {
    if (!art || !current || !user) return;
    if (!/^image\/(jpeg|png|webp)$/.test(art.type) || art.size > 10 * 1024 * 1024) return toast.error("Use a JPG, PNG or WebP under 10 MB.");
    setBusy(true);
    try {
      const up = await uploadImage(art, `animations/${user.uid}/${current.id}/art`);
      await patchSeries({ [kind]: up.secureUrl }, kind === "posterUrl" ? "Poster updated" : "Banner updated");
    } catch (error) { toast.error(String(error)); }
    finally { setBusy(false); }
  }

  async function uploadSubtitle(lang: string, sub: File | undefined): Promise<SubtitleTrack | null> {
    if (!sub || !user || !selected) return null;
    if (!/\.(vtt|srt)$/i.test(sub.name) || sub.size > 2 * 1024 * 1024) { toast.error("Use a .vtt or .srt file under 2 MB."); return null; }
    const vtt = srtToVtt(await sub.text());
    const named = new File([vtt], `${lang}-${Date.now()}.vtt`, { type: "text/vtt" });
    const up = await uploadAnyFile(named, `animations/${user.uid}/${selected}/subtitles`);
    return { lang, label: SUBTITLE_LANGUAGES[lang] ?? lang, url: up.secureUrl };
  }

  async function submitEpisode(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !selected || !rightsAccepted) return toast.error("Select a video and confirm ownership.");
    if (!["video/mp4", "video/webm", "video/quicktime"].includes(file.type) || file.size > 500 * 1024 * 1024)
      return toast.error("Use an MP4, WebM or MOV under 500 MB.");
    const iStart = parseClock(introStart);
    const iEnd = parseClock(introEnd);
    const credits = parseClock(creditsStart);
    if ([iStart, iEnd, credits].some((n) => Number.isNaN(n))) return toast.error("Write times like 1:30.");
    if ((iStart === null) !== (iEnd === null) || (iStart !== null && iEnd !== null && iEnd <= iStart))
      return toast.error("Give the intro a start and an end after it.");
    setBusy(true);
    try {
      const uploaded = await uploadVideo(file, `animations/${user?.uid}/${selected}`, setProgress);
      await api("/api/animation/episodes", {
        method: "POST", body: JSON.stringify({
          seriesId: selected, title: episodeTitle, episodeNumber, synopsis: episodeSynopsis,
          videoUrl: uploaded.secureUrl, publicId: uploaded.publicId,
          durationSeconds: duration, rightsAccepted,
          introStart: iStart, introEnd: iEnd, creditsStart: credits, subtitles: subs,
        }),
      });
      toast.success("Episode sent to admin review. It is not public yet.");
      setEpisodeTitle(""); setEpisodeSynopsis(""); setFile(null); setProgress(0); setRightsAccepted(false);
      setIntroStart(""); setIntroEnd(""); setCreditsStart(""); setSubs([]);
      await loadEpisodes(selected);
    } catch (error) { toast.error(String(error)); }
    finally { setBusy(false); }
  }

  const field = (label: string, value: "title" | "rightsEvidenceUrl" | "attribution" | "license" | "licenseUrl" | "audioLanguage", required = false, placeholder = "") => (
    <label className="flex flex-col gap-1.5 font-noto text-xs text-muted" key={value}>
      {label}
      <input className="input-base" value={draft[value]} required={required} maxLength={1000} placeholder={placeholder}
        onChange={e => setDraft(d => ({ ...d, [value]: e.target.value }))} />
    </label>
  );

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-gold/25 bg-bg2 p-5">
        <h2 className="font-cinzel text-xl text-text">Animation Studio</h2>
        <p className="mt-2 font-noto text-sm text-muted">Publish your own animated films or series on ÍléOtaku Screen. Every series and episode is reviewed before it appears. Viewers stream your episodes — they can&apos;t download them — and signed-in viewers see a watermark of their handle. No third-party anime without documented distribution rights.</p>
      </section>

      <form onSubmit={createSeries} className="space-y-3 rounded-2xl border border-bg4 bg-bg2 p-5">
        <h3 className="font-syne font-semibold text-text">Submit a new animation series</h3>
        {field("Series title", "title", true)}
        <label className="block font-noto text-xs text-muted">Synopsis
          <textarea className="input-base mt-1.5 min-h-24 w-full" minLength={20} maxLength={3000}
            value={draft.synopsis} onChange={e => setDraft(d => ({ ...d, synopsis: e.target.value }))} required />
        </label>
        <div className="space-y-1.5">
          <p className="font-noto text-xs text-muted">Genres (up to 4)</p>
          <GenrePicker value={draft.genres} onChange={(genres) => setDraft(d => ({ ...d, genres }))} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block font-noto text-xs text-muted">Age rating
            <select className="input-base mt-1.5 w-full" value={draft.maturity} onChange={e => setDraft(d => ({ ...d, maturity: e.target.value as Maturity }))}>
              {MATURITY_LEVELS.map((r) => <option key={r} value={r} disabled={!authorMayRate(r, profile)}>{MATURITY_LABEL[r]}</option>)}
            </select>
            <span className="mt-1 block text-[11px]">{MATURITY_HELP[draft.maturity]}</span>
          </label>
          {field("Audio language", "audioLanguage", false, "e.g. Yorùbá, English")}
        </div>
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
        <select className="input-base w-full" value={selected} onChange={e => { setSelected(e.target.value); setEpisodes([]); setEditing(null); }}>
          <option value="">Select a series to dress it and upload episodes</option>
          {series.map(s => <option key={s.id} value={s.id}>{s.title} ({s.status})</option>)}
        </select>

        {current && (
          <div className="space-y-4 rounded-xl bg-bg3/60 p-4" data-testid="studio-artwork">
            <h4 className="font-syne text-sm font-semibold text-text">Artwork &amp; details</h4>
            <div className="grid gap-4 sm:grid-cols-[120px_minmax(0,1fr)]">
              <div>
                <div className="aspect-[2/3] overflow-hidden rounded-lg bg-bg4">
                  {current.posterUrl && <img src={current.posterUrl} alt="" className="h-full w-full object-cover" />}
                </div>
                <label className="mt-2 block cursor-pointer text-center font-noto text-xs text-gold hover:underline">
                  {current.posterUrl ? "Change poster" : "Upload poster"}
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={busy} onChange={(e) => void uploadArt("posterUrl", e.target.files?.[0])} />
                </label>
                <p className="mt-1 text-center font-noto text-[10px] text-muted">Portrait, 2:3</p>
              </div>
              <div>
                <div className="aspect-video overflow-hidden rounded-lg bg-bg4">
                  {current.bannerUrl && <img src={current.bannerUrl} alt="" className="h-full w-full object-cover" />}
                </div>
                <label className="mt-2 block cursor-pointer font-noto text-xs text-gold hover:underline">
                  {current.bannerUrl ? "Change banner" : "Upload banner"}
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={busy} onChange={(e) => void uploadArt("bannerUrl", e.target.files?.[0])} />
                </label>
                <p className="mt-1 font-noto text-[10px] text-muted">Wide 16:9 key art for the Screen home hero and your series page. Keep the left third calm: the title sits there.</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <p className="font-noto text-xs text-muted">Genres</p>
              <GenrePicker value={current.genres ?? []} onChange={(genres) => void patchSeries({ genres }, "Genres saved")} />
            </div>
            <label className="block max-w-xs font-noto text-xs text-muted">Age rating
              <select className="input-base mt-1.5 w-full" value={animationMaturity(current)} onChange={(e) => void patchSeries({ maturity: e.target.value }, "Rating saved")}>
                {MATURITY_LEVELS.map((r) => (
                  <option key={r} value={r} disabled={!authorMayRate(r, profile) || (current.status === "approved" && maturityRank(r) < maturityRank(animationMaturity(current)))}>{MATURITY_LABEL[r]}</option>
                ))}
              </select>
              <span className="mt-1 block text-[11px]">Once a series is live, only a moderator can lower its rating.</span>
            </label>
          </div>
        )}

        {selected && <>
          <p className="font-noto text-xs text-muted">Upload videos for review. Episodes remain private until approved. The upload verifier requires Cloudinary API credentials on Vercel.</p>
          <form onSubmit={submitEpisode} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[120px_minmax(0,1fr)]">
              <label className="block font-noto text-xs text-muted">Episode no.
                <input type="number" className="input-base mt-1.5 w-full" min={1} max={10000} value={episodeNumber}
                  onChange={e => setEpisodeNumber(Number(e.target.value))} required />
              </label>
              <label className="block font-noto text-xs text-muted">Episode title
                <input className="input-base mt-1.5 w-full" value={episodeTitle} minLength={2} maxLength={160} required
                  onChange={e => setEpisodeTitle(e.target.value)} />
              </label>
            </div>
            <label className="block font-noto text-xs text-muted">Episode synopsis (optional)
              <textarea className="input-base mt-1.5 min-h-16 w-full" maxLength={1000} value={episodeSynopsis} onChange={e => setEpisodeSynopsis(e.target.value)} />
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
            <fieldset className="grid gap-3 rounded-xl border border-bg4 p-3 sm:grid-cols-3">
              <legend className="px-1 font-noto text-xs text-muted">Player markers (optional, like 1:30)</legend>
              <label className="block font-noto text-xs text-muted">Intro starts
                <input className="input-base mt-1.5 w-full" value={introStart} onChange={e => setIntroStart(e.target.value)} placeholder="0:05" inputMode="numeric" />
              </label>
              <label className="block font-noto text-xs text-muted">Intro ends
                <input className="input-base mt-1.5 w-full" value={introEnd} onChange={e => setIntroEnd(e.target.value)} placeholder="1:35" inputMode="numeric" />
              </label>
              <label className="block font-noto text-xs text-muted">End credits start
                <input className="input-base mt-1.5 w-full" value={creditsStart} onChange={e => setCreditsStart(e.target.value)} placeholder="22:40" inputMode="numeric" />
              </label>
              <p className="font-noto text-[11px] text-muted sm:col-span-3">Viewers get a “Skip intro” button during the intro, and the next episode is offered when the credits start.</p>
            </fieldset>
            <SubtitleEditor tracks={subs} onChange={setSubs} upload={uploadSubtitle} />
            {busy && <p className="font-noto text-xs text-gold">Uploading… {progress}%</p>}
            <label className="flex gap-2 font-noto text-xs text-muted">
              <input type="checkbox" checked={rightsAccepted} onChange={e => setRightsAccepted(e.target.checked)}/>
              I own or have written permission for the complete episode, including soundtrack and voices.
            </label>
            <button className="btn-primary" disabled={!rightsAccepted || busy || !file}>{busy ? "Verifying…" : "Submit episode for review"}</button>
          </form>
          <div className="space-y-2">
            {episodes.map(e => (
              <div key={e.id} className="rounded-lg bg-bg3 p-3 font-noto text-sm text-text">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>Ep {e.episodeNumber}: {e.title}</span>
                  <span className="flex items-center gap-3">
                    {(e.coins ?? 0) > 0 && <span className="rounded bg-gold/15 px-1.5 py-0.5 text-[11px] text-gold" data-testid="studio-episode-price">{coinsLabel(e.coins)}</span>}
                    <span className="text-gold">{e.status}</span>
                    {e.status !== "removed" && (
                      <button type="button" className="text-xs text-muted hover:text-gold" onClick={() => setEditing(editing === e.id ? null : e.id)}>
                        {editing === e.id ? "Close" : "Edit details"}
                      </button>
                    )}
                  </span>
                </div>
                {e.reviewNote && <p className="mt-1 w-full text-xs text-muted">Admin: {e.reviewNote}</p>}
                {editing === e.id && (
                  <EpisodeEditor
                    episode={e}
                    canCharge={canPriceChapters(profile)}
                    upload={uploadSubtitle}
                    save={async (patch) => {
                      await api("/api/animation/episodes", { method: "PATCH", body: JSON.stringify({ seriesId: selected, episodeId: e.id, ...patch }) });
                      toast.success("Episode updated");
                      setEditing(null);
                      await loadEpisodes(selected);
                    }}
                  />
                )}
              </div>
            ))}
          </div>
        </>}
      </section>
      <p className="font-noto text-xs text-muted">Free episodes are free for everyone, and Platinum members&apos; watch time on them pays animators each month from the Platinum pool. Monetised creators can also price episodes after the first; those are paid by their unlocks instead.</p>
    </div>
  );
}

function SubtitleEditor({ tracks, onChange, upload }: {
  tracks: SubtitleTrack[];
  onChange: (t: SubtitleTrack[]) => void;
  upload: (lang: string, file: File | undefined) => Promise<SubtitleTrack | null>;
}) {
  const [lang, setLang] = useState("en");
  const [uploading, setUploading] = useState(false);
  const free = Object.keys(SUBTITLE_LANGUAGES).filter((l) => !tracks.some((t) => t.lang === l));
  return (
    <div className="space-y-2 rounded-xl border border-bg4 p-3">
      <p className="font-noto text-xs text-muted">Subtitles (optional, .vtt or .srt)</p>
      {tracks.map((t) => (
        <div key={t.lang} className="flex items-center justify-between rounded-md bg-bg3 px-3 py-1.5 font-noto text-xs text-text">
          {t.label}
          <button type="button" className="text-muted hover:text-clay2" onClick={() => onChange(tracks.filter((x) => x.lang !== t.lang))}>Remove</button>
        </div>
      ))}
      {free.length > 0 && tracks.length < 8 && (
        <div className="flex flex-wrap items-center gap-2">
          <select className="input-base" value={free.includes(lang) ? lang : free[0]} onChange={(e) => setLang(e.target.value)} aria-label="Subtitle language">
            {free.map((l) => <option key={l} value={l}>{SUBTITLE_LANGUAGES[l]}</option>)}
          </select>
          <label className={`cursor-pointer rounded-full border border-gold/40 px-3 py-1.5 font-noto text-xs text-gold hover:bg-gold/10 ${uploading ? "opacity-50" : ""}`}>
            {uploading ? "Uploading…" : "Add subtitle file"}
            <input type="file" accept=".vtt,.srt,text/vtt" className="hidden" disabled={uploading} onChange={async (e) => {
              const chosen = free.includes(lang) ? lang : free[0];
              setUploading(true);
              try {
                const track = await upload(chosen, e.target.files?.[0]);
                if (track) onChange([...tracks, track]);
              } catch (error) { toast.error(String(error)); }
              finally { setUploading(false); e.target.value = ""; }
            }} />
          </label>
        </div>
      )}
    </div>
  );
}

function EpisodeEditor({ episode, canCharge, upload, save }: {
  episode: AnimationEpisode;
  canCharge: boolean;
  upload: (lang: string, file: File | undefined) => Promise<SubtitleTrack | null>;
  save: (patch: Record<string, unknown>) => Promise<void>;
}) {
  const [title, setTitle] = useState(episode.title);
  const [synopsis, setSynopsis] = useState(episode.synopsis ?? "");
  const [introStart, setIntroStart] = useState(formatClock(episode.introStart));
  const [introEnd, setIntroEnd] = useState(formatClock(episode.introEnd));
  const [credits, setCredits] = useState(formatClock(episode.creditsStart));
  const [subs, setSubs] = useState<SubtitleTrack[]>(episode.subtitles ?? []);
  const [saving, setSaving] = useState(false);
  const [price, setPrice] = useState(String(episode.coins ?? 0));
  const [pricing, setPricing] = useState(false);
  const priceable = canCharge && episode.status === "approved" && episode.episodeNumber > FREE_EPISODES;
  async function savePrice() {
    const coins = Number(price);
    if (!Number.isInteger(coins) || coins < 0 || coins > MAX_EPISODE_PRICE) return toast.error(`Choose 0 to ${MAX_EPISODE_PRICE} coins.`);
    if (coins > 0 && !episode.protected && !window.confirm("Paid episodes play only through private, expiring links. Turning this on switches off the episode's public video link. Continue?")) return;
    setPricing(true);
    try { await save({ coins }); }
    catch (error) { toast.error(error instanceof Error ? error.message : String(error)); }
    finally { setPricing(false); }
  }
  async function submit() {
    const a = parseClock(introStart);
    const b = parseClock(introEnd);
    const c = parseClock(credits);
    if ([a, b, c].some((n) => Number.isNaN(n))) return toast.error("Write times like 1:30.");
    if ((a === null) !== (b === null)) return toast.error("Give the intro both a start and an end, or clear both.");
    setSaving(true);
    try {
      await save({ title, synopsis, introStart: a, introEnd: b, creditsStart: c, subtitles: subs });
    } catch (error) { toast.error(String(error)); }
    finally { setSaving(false); }
  }
  return (
    <div className="mt-3 space-y-3 border-t border-bg4 pt-3">
      <input className="input-base w-full" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Episode title" />
      <textarea className="input-base min-h-16 w-full" value={synopsis} onChange={(e) => setSynopsis(e.target.value)} placeholder="Episode synopsis" maxLength={1000} />
      <div className="grid gap-2 sm:grid-cols-3">
        <input className="input-base" value={introStart} onChange={(e) => setIntroStart(e.target.value)} placeholder="Intro starts" aria-label="Intro starts" />
        <input className="input-base" value={introEnd} onChange={(e) => setIntroEnd(e.target.value)} placeholder="Intro ends" aria-label="Intro ends" />
        <input className="input-base" value={credits} onChange={(e) => setCredits(e.target.value)} placeholder="Credits start" aria-label="Credits start" />
      </div>
      <SubtitleEditor tracks={subs} onChange={setSubs} upload={upload} />
      <button type="button" className="btn-primary" disabled={saving} onClick={() => void submit()}>{saving ? "Saving…" : "Save episode"}</button>
      <div className="rounded-lg border border-bg4 p-3" data-testid="episode-price-editor">
        <p className="font-syne text-sm font-bold text-text">Episode price</p>
        {priceable ? (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input type="number" min={0} max={MAX_EPISODE_PRICE} step={1} className="input-base w-28" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Episode price in coins" />
              <span className="text-xs text-muted">coins (0 = free)</span>
              <button type="button" className="btn-ghost" disabled={pricing} onClick={() => void savePrice()}>{pricing ? "Saving…" : "Save price"}</button>
            </div>
            <p className="mt-2 text-xs text-muted">Viewers unlock it once with coins, or Platinum members with monthly credits. You earn from every unlock. Up to {MAX_EPISODE_PRICE} coins.</p>
          </>
        ) : (
          <p className="mt-1 text-xs text-muted">
            {!canCharge ? "Paid episodes open once you're a verified creator with monetisation on. Until then every episode is free; viewers can still send gifts."
              : episode.episodeNumber <= FREE_EPISODES ? "Your first episode is always free so viewers can try the series."
              : "You can set a price once this episode is approved."}
          </p>
        )}
      </div>
    </div>
  );
}

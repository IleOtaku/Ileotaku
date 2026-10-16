"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ArrowLeft, ArrowRight, Check, Film, ImageIcon, Loader2, Pause, Play, Plus, Scissors, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { drawEditorFrame, exportClipProject, readEditorClip } from "@/lib/browserVideoEditor";
import { editorDimensions, formatClipTime, MAX_EDITOR_CLIPS, MAX_EDITOR_SOURCE_BYTES, MAX_EDITOR_SECONDS, moveEditorClip, projectDuration, validateClipProject, type ClipProject, type EditorClip, type VideoAspect, type VideoLook } from "@/lib/videoEditor";

interface Props {
  files: File[];
  onCancel: () => void;
  onApply: (result: Awaited<ReturnType<typeof exportClipProject>>) => Promise<void>;
}

/** The preview and export share one canvas renderer, including text, crop, and filters. */
export default function VideoClipEditor({ files, onCancel, onApply }: Props) {
  const [clips, setClips] = useState<EditorClip[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [aspect, setAspect] = useState<VideoAspect>("original");
  const [fit, setFit] = useState<"contain" | "cover">("contain");
  const [look, setLook] = useState<VideoLook>("none");
  const [text, setText] = useState("");
  const [textPosition, setTextPosition] = useState<ClipProject["textPosition"]>("bottom");
  const [volume, setVolume] = useState(1);
  const [cover, setCover] = useState({ clipId: "", time: 0 });
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const ownedUrls = useRef(new Set<string>());
  const exportController = useRef<AbortController | null>(null);
  const loadController = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const selected = clips.find(c => c.id === selectedId) ?? clips[0];
  const selectedIndex = selected ? clips.indexOf(selected) : 0;
  const project = useMemo<ClipProject>(() => ({ clips, aspect, fit, look, text, textPosition, volume, coverClipId: cover.clipId, coverTime: cover.time }), [clips, aspect, fit, look, text, textPosition, volume, cover]);
  const duration = projectDuration(project);

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController(); loadController.current = controller;
    const urls = ownedUrls.current;
    Promise.allSettled(files.slice(0, MAX_EDITOR_CLIPS).map(file => readEditorClip(file, controller.signal))).then(results => {
      const ready: EditorClip[] = [];
      for (const result of results) {
        if (result.status === "fulfilled") {
          if (controller.signal.aborted) URL.revokeObjectURL(result.value.url);
          else { urls.add(result.value.url); ready.push(result.value); }
        } else if (!controller.signal.aborted) setError(result.reason instanceof Error ? result.reason.message : "Couldn't read a clip.");
      }
      if (controller.signal.aborted) return;
      setClips(ready); setSelectedId(ready[0]?.id ?? ""); setCover({ clipId: ready[0]?.id ?? "", time: 0 }); setLoading(false);
      if (files.length > MAX_EDITOR_CLIPS) toast("Only the first 8 clips were imported.");
    });
    return () => {
      alive.current = false; controller.abort(); exportController.current?.abort();
      urls.forEach(url => URL.revokeObjectURL(url)); urls.clear();
    };
  }, [files]);

  const paint = useCallback(() => {
    const video = videoRef.current, canvas = canvasRef.current;
    if (!video || video.readyState < 2 || !canvas || !project.clips.length) return;
    const dimensions = editorDimensions(project);
    if (canvas.width !== dimensions.width) canvas.width = dimensions.width;
    if (canvas.height !== dimensions.height) canvas.height = dimensions.height;
    const context = canvas.getContext("2d", { alpha: false });
    if (context) drawEditorFrame(context, video, project);
  }, [project]);
  useEffect(() => { paint(); }, [paint]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !selected) return;
    video.playbackRate = selected.speed; video.muted = selected.muted; video.volume = volume;
    if (video.readyState >= 1 && (video.currentTime < selected.start || video.currentTime >= selected.end)) video.currentTime = selected.start;
  }, [selected, volume]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const draw = () => { paint(); frame = requestAnimationFrame(draw); };
    frame = requestAnimationFrame(draw); return () => cancelAnimationFrame(frame);
  }, [paint, playing]);

  function patchClip(patch: Partial<EditorClip>) {
    if (!selected) return;
    setError(""); setClips(current => current.map(clip => clip.id === selected.id ? { ...clip, ...patch } : clip));
  }
  async function importMore(event: React.ChangeEvent<HTMLInputElement>) {
    const chosen = [...(event.target.files ?? [])]; event.target.value = "";
    if (!chosen.length || loading || exporting) return;
    const available = MAX_EDITOR_CLIPS - clips.length;
    if (chosen.length > available) { toast.error(`You can add ${available} more clips.`); return; }
    if (clips.reduce((sum, clip) => sum + clip.file.size, 0) + chosen.reduce((sum, file) => sum + file.size, 0) > MAX_EDITOR_SOURCE_BYTES) { toast.error("Source clips together must be under 200 MB."); return; }
    setLoading(true); setError("");
    const controller = loadController.current!;
    const results = await Promise.allSettled(chosen.map(file => readEditorClip(file, controller.signal)));
    const added: EditorClip[] = [];
    for (const result of results) {
      if (result.status === "fulfilled") {
        if (!alive.current) URL.revokeObjectURL(result.value.url);
        else { ownedUrls.current.add(result.value.url); added.push(result.value); }
      } else if (alive.current) setError(result.reason instanceof Error ? result.reason.message : "Couldn't import this clip.");
    }
    if (alive.current) { setClips(current => [...current, ...added]); setLoading(false); }
  }
  async function apply() {
    setError(""); videoRef.current?.pause();
    try { validateClipProject(project); } catch (error) { setError((error as Error).message); return; }
    setExporting(true); setProgress(0);
    const controller = new AbortController(); exportController.current = controller;
    try { const result = await exportClipProject(project, setProgress, controller.signal); if (!controller.signal.aborted) await onApply(result); }
    catch (error) { if (alive.current) setError(error instanceof Error ? error.message : "Couldn't export this edit."); }
    finally { if (alive.current) setExporting(false); }
  }
  function removeClip() {
    if (!selected) return;
    videoRef.current?.pause();
    const next = clips.filter(c => c.id !== selected.id);
    setClips(next); setSelectedId(next[Math.min(selectedIndex, next.length - 1)]?.id ?? "");
    if (cover.clipId === selected.id) setCover({ clipId: next[0]?.id ?? "", time: next[0]?.start ?? 0 });
    URL.revokeObjectURL(selected.url); ownedUrls.current.delete(selected.url);
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-gold/20 bg-[#0d1017] text-ivory" aria-label="Video clip editor">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-gradient-to-r from-clay/15 to-gold/5 p-4">
        <div><p className="flex items-center gap-2 font-syne text-sm font-bold"><Scissors className="h-4 w-4 text-gold" /> Clip Studio</p><p className="mt-1 text-[11px] text-white/50">Your story. Your cut.</p></div>
        <button type="button" onClick={onCancel} disabled={exporting} aria-label="Cancel clip edit" className="rounded-full p-2 text-white/60 hover:bg-white/10 disabled:opacity-30"><X className="h-4 w-4" /></button>
      </div>
      {loading && !selected ? <div className="flex items-center justify-center gap-2 p-12 text-sm text-white/60"><Loader2 className="h-5 w-5 animate-spin" /> Reading your clips…</div> : selected && (
        <>
          <div className="relative flex min-h-[180px] justify-center bg-black p-3">
            <canvas ref={canvasRef} className="max-h-[300px] max-w-full object-contain" aria-label="Edited video preview" />
            <video key={selected.id} ref={videoRef} src={selected.url} playsInline preload="auto" muted={selected.muted} className="pointer-events-none absolute h-px w-px opacity-0" aria-hidden="true"
              onLoadedMetadata={e => { e.currentTarget.currentTime = selected.start; e.currentTarget.playbackRate = selected.speed; e.currentTarget.volume = volume; setPlayhead(selected.start); }}
              onLoadedData={paint} onSeeked={paint} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
              onTimeUpdate={e => { const video = e.currentTarget; setPlayhead(video.currentTime); if (video.currentTime >= selected.end) { video.pause(); video.currentTime = selected.start; } paint(); }} />
          </div>
          <div className="space-y-4 p-4">
            <div className="flex items-center gap-3">
              <button type="button" aria-label={playing ? "Pause preview" : "Play preview"} disabled={exporting} onClick={() => { const video = videoRef.current; if (!video) return; if (video.paused) video.play().catch(() => toast.error("Couldn't play this clip.")); else video.pause(); }} className="rounded-full bg-white/10 p-2.5 hover:bg-white/20">{playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}</button>
              <input type="range" min={selected.start} max={selected.end} step={0.05} value={Math.min(selected.end, Math.max(selected.start, playhead))} disabled={exporting} aria-label="Preview playhead" onChange={e => { const time = Number(e.target.value); if (videoRef.current) videoRef.current.currentTime = time; setPlayhead(time); }} className="min-w-0 flex-1 accent-[#d4a843]" />
              <span className="shrink-0 font-mono text-[10px] text-white/60">{formatClipTime(playhead)} / {formatClipTime(selected.duration)}</span>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Clip sequence">
              {clips.map((clip, i) => <button type="button" key={clip.id} disabled={exporting} onClick={() => { videoRef.current?.pause(); setSelectedId(clip.id); }} className={`flex min-w-[100px] max-w-[130px] shrink-0 flex-col gap-1 rounded-xl border px-3 py-2 text-left ${clip.id === selected.id ? "border-gold bg-gold/10" : "border-white/10 bg-white/5"}`}>
                <span className="flex items-center gap-1.5 text-[10px] font-bold text-gold"><Film className="h-3 w-3" /> CLIP {i + 1}</span><span className="w-full truncate text-[11px]">{clip.file.name}</span><span className="text-[10px] text-white/40">{((clip.end - clip.start) / clip.speed).toFixed(1)}s · {clip.speed}×</span>
              </button>)}
              {clips.length < MAX_EDITOR_CLIPS && <button type="button" disabled={exporting || loading} onClick={() => fileRef.current?.click()} className="flex min-w-[70px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/20 text-[10px] text-white/60"><Plus className="h-4 w-4" /> Add clips</button>}
            </div>
            <fieldset disabled={exporting || loading} className="space-y-4 disabled:opacity-50">
              <div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold">Edit clip {selectedIndex + 1}</p><div className="flex gap-1">
                <button type="button" disabled={selectedIndex === 0} aria-label="Move clip earlier" onClick={() => setClips(current => moveEditorClip(current, selectedIndex, selectedIndex - 1))} className="rounded-lg bg-white/5 p-2 disabled:opacity-20"><ArrowLeft className="h-3.5 w-3.5" /></button>
                <button type="button" disabled={selectedIndex === clips.length - 1} aria-label="Move clip later" onClick={() => setClips(current => moveEditorClip(current, selectedIndex, selectedIndex + 1))} className="rounded-lg bg-white/5 p-2 disabled:opacity-20"><ArrowRight className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label="Remove selected clip" onClick={removeClip} className="rounded-lg bg-white/5 p-2 text-red-300"><Trash2 className="h-3.5 w-3.5" /></button>
              </div></div>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-[11px] text-white/60">Start · {selected.start.toFixed(1)}s<input type="range" aria-label="Clip trim start" min={0} max={Math.max(0, selected.end - 0.25)} step={0.05} value={selected.start} onChange={e => { const start = Number(e.target.value); patchClip({ start }); if (videoRef.current) videoRef.current.currentTime = start; }} className="mt-2 w-full accent-[#d4a843]" /></label>
                <label className="text-[11px] text-white/60">End · {selected.end.toFixed(1)}s<input type="range" aria-label="Clip trim end" min={selected.start + 0.25} max={selected.duration} step={0.05} value={selected.end} onChange={e => patchClip({ end: Number(e.target.value) })} className="mt-2 w-full accent-[#d4a843]" /></label>
                <label className="text-[11px] text-white/60">Speed<select aria-label="Clip speed" value={selected.speed} onChange={e => patchClip({ speed: Number(e.target.value) })} className="input-base mt-1 text-xs">{[0.5, 1, 1.5, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}</select></label>
                <button type="button" onClick={() => patchClip({ muted: !selected.muted })} className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-white/10 text-xs">{selected.muted ? <VolumeX className="h-4 w-4 text-gold" /> : <Volume2 className="h-4 w-4" />}{selected.muted ? "Clip muted" : "Original audio"}</button>
              </div>
              <div className="grid grid-cols-3 gap-2 border-t border-white/10 pt-4">
                <label className="text-[11px] text-white/60">Canvas<select aria-label="Video aspect ratio" value={aspect} onChange={e => setAspect(e.target.value as VideoAspect)} className="input-base mt-1 px-2 text-xs">{["original", "9:16", "1:1", "16:9"].map(value => <option key={value} value={value}>{value === "original" ? "Original" : value}</option>)}</select></label>
                <label className="text-[11px] text-white/60">Framing<select aria-label="Video framing" value={fit} onChange={e => setFit(e.target.value as "contain" | "cover")} className="input-base mt-1 px-2 text-xs"><option value="contain">Fit</option><option value="cover">Fill / crop</option></select></label>
                <label className="text-[11px] text-white/60">Look<select aria-label="Video filter" value={look} onChange={e => setLook(e.target.value as VideoLook)} className="input-base mt-1 px-2 text-xs"><option value="none">Natural</option><option value="mono">Mono</option><option value="warm">Warm</option><option value="cool">Cool</option></select></label>
              </div>
              <label className="block text-[11px] text-white/60">Text on video<input value={text} onChange={e => setText(e.target.value)} maxLength={80} placeholder="Add a title or a short line…" className="input-base mt-1 text-xs" /></label>
              {text && <div className="flex gap-2">{(["top", "center", "bottom"] as const).map(position => <button type="button" key={position} onClick={() => setTextPosition(position)} aria-pressed={position === textPosition} className={`flex-1 rounded-lg border py-1.5 text-[10px] capitalize ${position === textPosition ? "border-gold/50 bg-gold/10 text-gold" : "border-white/10 text-white/50"}`}>{position}</button>)}</div>}
              <label className="flex items-center gap-3 text-[11px] text-white/60"><Volume2 className="h-4 w-4" /> Volume<input type="range" aria-label="Original audio volume" min={0} max={1} step={0.05} value={volume} onChange={e => setVolume(Number(e.target.value))} className="min-w-0 flex-1 accent-[#d4a843]" /><span>{Math.round(volume * 100)}%</span></label>
              <button type="button" onClick={() => { setCover({ clipId: selected.id, time: playhead }); toast.success("Cover frame selected."); }} className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 py-2.5 text-xs"><ImageIcon className="h-4 w-4 text-gold" /> Use this frame as cover {cover.clipId === selected.id && <Check className="h-3.5 w-3.5 text-gold" />}</button>
              <p className="text-[10px] text-white/40">Cover: clip {Math.max(1, clips.findIndex(c => c.id === cover.clipId) + 1)} at {cover.time.toFixed(1)}s. Add a soundtrack after applying your edit.</p>
            </fieldset>
          </div>
        </>
      )}
      <input type="file" ref={fileRef} multiple accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.webm,.m4v" onChange={importMore} className="hidden" />
      <div className="space-y-3 border-t border-white/10 p-4">
        {error && <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 p-3 text-xs text-red-200">{error}</p>}
        {duration > MAX_EDITOR_SECONDS && <p role="alert" className="text-xs text-gold">Trim your edit to 3 minutes or less before continuing.</p>}
        {exporting ? <div aria-live="polite"><div className="mb-2 flex justify-between text-xs"><span>Exporting your edit… {progress}%</span><button type="button" onClick={() => exportController.current?.abort(new Error("Export cancelled. Your edit is still here."))} className="text-gold">Cancel export</button></div><div className="h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-gold transition-all" style={{ width: `${progress}%` }} /></div><p className="mt-2 text-[10px] text-white/40">Keep this tab visible. Export takes roughly as long as your edit.</p></div> : <div className="flex items-center justify-between gap-3"><p className="text-xs text-white/60">{clips.length} clips · {formatClipTime(duration)}</p><button type="button" onClick={apply} disabled={loading || !clips.length || duration > MAX_EDITOR_SECONDS} className="btn-primary text-xs disabled:opacity-40"><Check className="h-4 w-4" /> Apply & upload</button></div>}
        <p className="text-[10px] leading-relaxed text-white/35">Edited exports: up to 1080p, 3 minutes, 100 MB. Unedited single clips keep their original quality.</p>
      </div>
    </section>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clapperboard,
  Film,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  Plus,
  Save,
  Scissors,
  Trash2,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import { useAuth } from "@/hooks/useAuth";
import {
  CLIP_FILTERS,
  MAX_STUDIO_CLIPS,
  clipDuration,
  drawClipFrame,
  outputSize,
  projectDuration,
  readStudioClip,
  renderClipProject,
  splitClip,
  studioExportSupported,
  validateProject,
  type StudioClip,
  type StudioSettings,
  type ClipFilter,
} from "@/lib/clipStudio";
import {
  getClipDraft,
  saveClipDraft,
  type ClipDraft,
} from "@/lib/clipStudioDrafts";
import type { EditingApp } from "@/types";

interface Props {
  onClose: () => void;
  onApply: (
    file: File,
    duration: number,
    shortEdge: number,
    onProgress: (n: number) => void,
  ) => Promise<void>;
  onEditingAppChange?: (app: EditingApp) => void;
}
const GUIDES = [
  {
    app: "capcut" as const,
    label: "CapCut",
    detail:
      "Export your edit as a video to your device, then import the saved MP4 or MOV here.",
    href: "https://www.capcut.com/help/how-to-export-pro-project",
  },
  {
    app: "alightmotion" as const,
    label: "Alight Motion",
    detail:
      "Open your project → Export → Video. Save an MP4, then import it here.",
    href: "https://support.alightmotion.com/hc/en-us/articles/10537514944785-I-can-t-export-my-project-What-should-I-do",
  },
  {
    app: "aftereffects" as const,
    label: "After Effects",
    detail:
      "Render your composition as H.264 (.mp4) from the Render Queue or Adobe Media Encoder, then import it here.",
    href: "https://helpx.adobe.com/after-effects/desktop/using/video/how-to-export-h264-mp4-files-in-after-effects.html",
  },
];
const timeLabel = (n: number) =>
  `${Math.floor(n / 60)}:${(n % 60).toFixed(1).padStart(4, "0")}`;
const buttonClass =
  "rounded-lg border border-white/15 px-3 py-2 text-xs text-white/70 disabled:opacity-30";

export default function ClipStudio({
  onClose,
  onApply,
  onEditingAppChange,
}: Props) {
  const { user } = useAuth();
  const [clips, setClips] = useState<StudioClip[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [settings, setSettings] = useState<StudioSettings>({
    aspect: "9:16",
    fit: "cover",
    resolution: 720,
  });
  const [phase, setPhase] = useState<
    "idle" | "importing" | "rendering" | "uploading" | "saving"
  >("idle");
  const [progress, setProgress] = useState(0);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const [savedDraft, setSavedDraft] = useState<ClipDraft | null>(null);
  const [closeConfirm, setCloseConfirm] = useState(false);
  const [guideApp, setGuideApp] = useState<EditingApp | null>(null);
  const [dirty, setDirty] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const urls = useRef(new Set<string>());
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const busy = phase !== "idle";
  const selected = clips.find((clip) => clip.id === selectedId) ?? clips[0];
  const sourceUrl = selected?.url;
  const sourceId = selected?.id;
  const selectedIndex = selected ? clips.indexOf(selected) : -1;
  const duration = projectDuration(clips);
  const guide = GUIDES.find((item) => item.app === guideApp);

  useEffect(() => {
    mounted.current = true;
    const objectUrls = urls.current;
    const before = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      mounted.current = false;
      controller.current?.abort();
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
      document.body.style.overflow = originalOverflow;
      if (before?.isConnected) before.focus();
    };
  }, []);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    getClipDraft(user.uid)
      .then((draft) => {
        if (!cancelled) setSavedDraft(draft);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !sourceUrl) return;
    video.pause();
    setPlaying(false);
    video.src = sourceUrl;
    video.load();
  }, [sourceId, sourceUrl]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !selected) return;
    video.playbackRate = selected.speed;
    video.volume = selected.volume;
    if (
      video.readyState >= 1 &&
      (video.currentTime < selected.start || video.currentTime > selected.end)
    )
      video.currentTime = selected.start;
  }, [selected]);
  useEffect(() => {
    if (!selected) return;
    let frame = 0;
    const render = () => {
      const ctx = canvasRef.current?.getContext("2d");
      if (ctx && videoRef.current)
        drawClipFrame(ctx, videoRef.current, selected, settings);
      if (playing) frame = requestAnimationFrame(render);
    };
    render();
    return () => cancelAnimationFrame(frame);
  }, [selected, settings, playing, playhead]);

  function patchClip(patch: Partial<StudioClip>) {
    if (!selected || busy) return;
    setClips((current) =>
      current.map((clip) =>
        clip.id === selected.id ? { ...clip, ...patch } : clip,
      ),
    );
    setDirty(true);
    setError("");
  }
  function patchSettings(patch: Partial<StudioSettings>) {
    setSettings((current) => ({ ...current, ...patch }));
    setDirty(true);
  }
  async function importFiles(files: File[]) {
    if (!files.length || busy) return;
    if (clips.length + files.length > MAX_STUDIO_CLIPS) {
      setError(
        "The timeline holds up to 8 clips. Remove a clip before adding more.",
      );
      return;
    }
    const allBytes =
      [
        ...new Map(clips.map((clip) => [clip.url, clip.file.size])).values(),
      ].reduce((sum, n) => sum + n, 0) +
      files.reduce((sum, file) => sum + file.size, 0);
    if (allBytes > 300 * 1024 * 1024) {
      setError(
        "Keep source videos under 300 MB in total for this device edit.",
      );
      return;
    }
    setPhase("importing");
    setError("");
    const next: StudioClip[] = [];
    try {
      for (const file of files) {
        const clip = await readStudioClip(file);
        if (!mounted.current) {
          URL.revokeObjectURL(clip.url);
          return;
        }
        urls.current.add(clip.url);
        next.push(clip);
      }
      setClips((current) => [...current, ...next]);
      setSelectedId(next[0].id);
      setDirty(true);
    } catch (error) {
      next.forEach((clip) => {
        URL.revokeObjectURL(clip.url);
        urls.current.delete(clip.url);
      });
      if (mounted.current)
        setError(
          error instanceof Error
            ? error.message
            : "Couldn't import these clips.",
        );
    } finally {
      if (mounted.current) setPhase("idle");
    }
  }
  async function saveEdit(close = false) {
    if (!user || !clips.length) return;
    setPhase("saving");
    setError("");
    try {
      await saveClipDraft(user.uid, clips, settings);
      setDirty(false);
      toast.success("Edit saved on this device.");
      if (close) onClose();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Couldn't save this edit.",
      );
    } finally {
      if (mounted.current) setPhase("idle");
    }
  }
  function restoreDraft() {
    if (!savedDraft) return;
    urls.current.forEach((url) => URL.revokeObjectURL(url));
    urls.current.clear();
    const restored = savedDraft.clips.map((clip) => {
      const url = URL.createObjectURL(clip.file);
      urls.current.add(url);
      return { ...clip, url };
    });
    setClips(restored);
    setSelectedId(restored[0]?.id ?? "");
    setSettings(savedDraft.settings);
    setSavedDraft(null);
    setDirty(false);
  }
  function moveClip(from: number, to: number) {
    if (busy || to < 0 || to >= clips.length) return;
    const next = [...clips],
      [clip] = next.splice(from, 1);
    next.splice(to, 0, clip);
    setClips(next);
    setDirty(true);
  }
  async function applyEdit() {
    try {
      validateProject(clips);
    } catch (error) {
      setError((error as Error).message);
      return;
    }
    videoRef.current?.pause();
    setPlaying(false);
    setError("");
    setPhase("rendering");
    setProgress(0);
    controller.current = new AbortController();
    try {
      const file = await renderClipProject(
        clips,
        settings,
        setProgress,
        controller.current.signal,
      );
      setPhase("uploading");
      setProgress(0);
      await onApply(file, duration, settings.resolution, setProgress);
      setDirty(false);
      onClose();
    } catch (error) {
      if (mounted.current)
        setError(
          error instanceof DOMException && error.name === "AbortError"
            ? "Export cancelled. Your edit is still here."
            : error instanceof Error
              ? error.message
              : "Couldn't export this video.",
        );
    } finally {
      if (mounted.current) setPhase("idle");
    }
  }
  const size = outputSize(settings.aspect, 360);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[240] flex items-center justify-center bg-black/85 sm:p-4"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          if (!busy) {
            if (dirty) setCloseConfirm(true);
            else onClose();
          }
        }
        if (event.key === "Tab") {
          const nodes = dialogRef.current?.querySelectorAll<HTMLElement>(
            "button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]",
          );
          if (!nodes?.length) return;
          const first = nodes[0],
            last = nodes[nodes.length - 1];
          if (
            event.shiftKey &&
            (document.activeElement === first ||
              document.activeElement === dialogRef.current)
          ) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="clip-studio-title"
        className="relative flex h-[100dvh] w-full max-w-6xl flex-col overflow-hidden bg-[#100e0b] text-white outline-none sm:h-[min(92dvh,900px)] sm:rounded-3xl sm:border sm:border-white/10"
        data-testid="clip-studio"
      >
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Clapperboard className="hidden h-6 w-6 text-gold sm:block" />
            <div>
              <h2
                id="clip-studio-title"
                className="font-syne text-base font-bold"
              >
                Clip Studio <span className="text-gold">✦</span>
              </h2>
              <p className="text-[10px] text-white/45">Your clips. Your cut.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => saveEdit()}
              disabled={busy || !clips.length}
              aria-label="Save edit on this device"
              className={buttonClass}
            >
              <Save className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={applyEdit}
              disabled={busy || !clips.length || duration > 180}
              className="flex items-center gap-1.5 rounded-xl bg-gold px-3 py-2 text-xs font-bold text-black disabled:opacity-35"
            >
              <Check className="h-4 w-4" /> Use video
            </button>
            <button
              type="button"
              onClick={() => {
                if (!busy) {
                  if (dirty) setCloseConfirm(true);
                  else onClose();
                }
              }}
              disabled={busy}
              aria-label="Close Clip Studio"
              className="rounded-xl p-2 text-white/60 disabled:opacity-30"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {savedDraft && !clips.length && (
            <div className="m-4 flex items-center justify-between gap-3 rounded-xl border border-gold/25 bg-gold/5 p-3 text-xs">
              <span className="text-white/70">
                A saved edit is waiting on this device.
              </span>
              <button
                type="button"
                onClick={restoreDraft}
                className="font-semibold text-gold"
              >
                Restore edit
              </button>
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="mx-4 mt-4 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs leading-relaxed text-red-200"
            >
              {error}
            </div>
          )}
          {!clips.length ? (
            <div
              className="mx-auto flex min-h-[340px] max-w-xl flex-col items-center justify-center px-5 py-8 text-center"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void importFiles(Array.from(event.dataTransfer.files));
              }}
            >
              <div className="mb-5 rounded-3xl border border-gold/20 bg-gold/5 p-6">
                <Film className="h-12 w-12 text-gold" />
              </div>
              <h3 className="font-syne text-2xl font-bold">
                Turn a few clips into a story.
              </h3>
              <p className="mt-3 max-w-sm text-sm leading-relaxed text-white/50">
                Trim the good parts. Find the right order. Add your words. Bring
                a finished edit from another app, or build one here.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                className="mt-6 flex items-center gap-2 rounded-full bg-gold px-6 py-3 text-sm font-bold text-black disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}{" "}
                Add clips
              </button>
              <p className="mt-3 text-[11px] text-white/35">
                Drop files here · MP4, MOV, WebM · 8 clips · 100 MB per clip
              </p>
            </div>
          ) : (
            <div className="grid lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="flex min-w-0 flex-col items-center justify-center bg-black/30 px-4 py-5">
                <div
                  className="flex max-w-full items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black"
                  style={{
                    aspectRatio: settings.aspect.replace(":", "/"),
                    maxHeight: "min(45dvh,430px)",
                    width:
                      settings.aspect === "9:16"
                        ? "min(100%,240px)"
                        : "min(100%,490px)",
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    width={size.width}
                    height={size.height}
                    className="block h-full w-full object-contain"
                    aria-label="Edited clip preview"
                  />
                </div>
                <video
                  ref={videoRef}
                  playsInline
                  preload="auto"
                  className="pointer-events-none absolute h-px w-px opacity-0"
                  onLoadedMetadata={() => {
                    if (!selected || !videoRef.current) return;
                    const video = videoRef.current;
                    video.currentTime = selected.start;
                    video.volume = selected.volume;
                    video.playbackRate = selected.speed;
                    setPlayhead(selected.start);
                  }}
                  onLoadedData={() => {
                    const ctx = canvasRef.current?.getContext("2d");
                    if (ctx && selected && videoRef.current)
                      drawClipFrame(ctx, videoRef.current, selected, settings);
                  }}
                  onSeeked={() => {
                    if (videoRef.current)
                      setPlayhead(videoRef.current.currentTime);
                  }}
                  onTimeUpdate={() => {
                    const video = videoRef.current;
                    if (!video || !selected) return;
                    setPlayhead(video.currentTime);
                    if (video.currentTime >= selected.end) {
                      video.pause();
                      setPlaying(false);
                    }
                  }}
                  onEnded={() => setPlaying(false)}
                  onError={() =>
                    setError(
                      "This browser couldn't play this clip. Try an H.264 MP4 export.",
                    )
                  }
                />
                <div className="mt-4 flex w-full max-w-md items-center gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={playing ? "Pause clip" : "Play clip"}
                    className="rounded-full border border-white/15 p-2"
                    onClick={async () => {
                      const video = videoRef.current;
                      if (!video || !selected) return;
                      if (playing) {
                        video.pause();
                        setPlaying(false);
                      } else {
                        if (video.currentTime >= selected.end - 0.05)
                          video.currentTime = selected.start;
                        try {
                          await video.play();
                          setPlaying(true);
                        } catch {
                          setError("Couldn't play this clip. Tap Play again.");
                        }
                      }
                    }}
                  >
                    {playing ? (
                      <Pause className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                  </button>
                  <input
                    aria-label="Clip playhead"
                    type="range"
                    min={selected.start}
                    max={selected.end}
                    step={0.01}
                    value={Math.max(
                      selected.start,
                      Math.min(selected.end, playhead),
                    )}
                    disabled={busy}
                    onChange={(event) => {
                      if (videoRef.current)
                        videoRef.current.currentTime = Number(
                          event.target.value,
                        );
                      setPlayhead(Number(event.target.value));
                    }}
                    className="min-w-0 flex-1 accent-[#d4a843]"
                  />
                  <span className="min-w-[76px] text-right font-mono text-[10px] text-white/45">
                    {timeLabel(playhead)} / {timeLabel(selected.end)}
                  </span>
                </div>
              </div>
              <fieldset
                disabled={busy}
                className="min-w-0 space-y-5 border-t border-white/10 p-4 disabled:opacity-50 lg:border-l lg:border-t-0 lg:p-5"
              >
                <div>
                  <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.2em] text-gold">
                    Clip {selectedIndex + 1} ·{" "}
                    {timeLabel(clipDuration(selected))}
                  </p>
                  <label className="flex justify-between text-xs text-white/60">
                    Trim start{" "}
                    <span className="font-mono">
                      {timeLabel(selected.start)}
                    </span>
                  </label>
                  <input
                    aria-label="Trim start"
                    type="range"
                    min={0}
                    max={Math.max(0, selected.end - 0.25)}
                    step={0.05}
                    value={selected.start}
                    onChange={(event) =>
                      patchClip({ start: Number(event.target.value) })
                    }
                    className="mt-2 w-full accent-[#d4a843]"
                  />
                  <label className="mt-2 flex justify-between text-xs text-white/60">
                    Trim end{" "}
                    <span className="font-mono">{timeLabel(selected.end)}</span>
                  </label>
                  <input
                    aria-label="Trim end"
                    type="range"
                    min={selected.start + 0.25}
                    max={selected.duration}
                    step={0.05}
                    value={selected.end}
                    onChange={(event) =>
                      patchClip({ end: Number(event.target.value) })
                    }
                    className="mt-2 w-full accent-[#d4a843]"
                  />
                  <button
                    type="button"
                    disabled={
                      clips.length >= MAX_STUDIO_CLIPS ||
                      playhead - selected.start < 0.25 ||
                      selected.end - playhead < 0.25
                    }
                    onClick={() => {
                      try {
                        const parts = splitClip(
                          selected,
                          playhead,
                          crypto.randomUUID(),
                        );
                        setClips((current) =>
                          current.flatMap((clip) =>
                            clip.id === selected.id ? parts : [clip],
                          ),
                        );
                        setDirty(true);
                      } catch (error) {
                        setError((error as Error).message);
                      }
                    }}
                    className={`mt-2 flex items-center gap-2 ${buttonClass}`}
                  >
                    <Scissors className="h-3.5 w-3.5" /> Split at playhead
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-white/60">
                    Speed
                    <select
                      aria-label="Clip speed"
                      value={selected.speed}
                      onChange={(event) =>
                        patchClip({ speed: Number(event.target.value) })
                      }
                      className="mt-2 w-full rounded-lg border border-white/15 bg-[#1c1913] p-2 text-white"
                    >
                      {[0.5, 1, 1.5, 2].map((speed) => (
                        <option key={speed} value={speed}>
                          {speed}×
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-white/60">
                    Original audio · {Math.round(selected.volume * 100)}%
                    <input
                      aria-label="Original audio volume"
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selected.volume}
                      onChange={(event) =>
                        patchClip({ volume: Number(event.target.value) })
                      }
                      className="mt-4 w-full accent-[#d4a843]"
                    />
                  </label>
                </div>
                <div>
                  <p className="mb-2 text-xs text-white/60">Look</p>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.keys(CLIP_FILTERS).map((filter) => (
                      <button
                        key={filter}
                        type="button"
                        onClick={() =>
                          patchClip({ filter: filter as ClipFilter })
                        }
                        aria-pressed={selected.filter === filter}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] capitalize ${selected.filter === filter ? "border-gold bg-gold/10 text-gold" : "border-white/15 text-white/50"}`}
                      >
                        {filter}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="clip-overlay-text"
                    className="text-xs text-white/60"
                  >
                    Text on this clip
                  </label>
                  <input
                    id="clip-overlay-text"
                    maxLength={100}
                    value={selected.text}
                    onChange={(event) =>
                      patchClip({ text: event.target.value })
                    }
                    placeholder="Say it in your own words…"
                    className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 p-2.5 text-sm placeholder:text-white/25"
                  />
                  <div className="mt-2 flex gap-2">
                    {(["top", "center", "bottom"] as const).map((position) => (
                      <button
                        key={position}
                        type="button"
                        aria-pressed={selected.textPosition === position}
                        onClick={() => patchClip({ textPosition: position })}
                        className={`rounded-md px-2 py-1 text-[10px] capitalize ${selected.textPosition === position ? "bg-white/15 text-white" : "text-white/40"}`}
                      >
                        {position}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-[10px] text-white/50">
                    Frame
                    <select
                      aria-label="Video aspect ratio"
                      value={settings.aspect}
                      onChange={(event) =>
                        patchSettings({
                          aspect: event.target
                            .value as StudioSettings["aspect"],
                        })
                      }
                      className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#1c1913] p-2 text-xs text-white"
                    >
                      {["9:16", "1:1", "16:9"].map((aspect) => (
                        <option key={aspect}>{aspect}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[10px] text-white/50">
                    Fit
                    <select
                      aria-label="Video crop"
                      value={settings.fit}
                      onChange={(event) =>
                        patchSettings({
                          fit: event.target.value as StudioSettings["fit"],
                        })
                      }
                      className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#1c1913] p-2 text-xs text-white"
                    >
                      <option value="cover">Fill</option>
                      <option value="contain">Fit</option>
                    </select>
                  </label>
                  <label className="text-[10px] text-white/50">
                    Export
                    <select
                      aria-label="Export resolution"
                      value={settings.resolution}
                      onChange={(event) =>
                        patchSettings({
                          resolution: Number(event.target.value) as 720 | 1080,
                        })
                      }
                      className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#1c1913] p-2 text-xs text-white"
                    >
                      <option value={720}>720p</option>
                      <option value={1080}>1080p</option>
                    </select>
                  </label>
                </div>
              </fieldset>
            </div>
          )}
          <details className="mx-4 mb-4 rounded-2xl border border-white/10 bg-white/[0.025] p-4">
            <summary className="cursor-pointer text-xs font-semibold text-white/70">
              Bring an edit from CapCut, Alight Motion, or After Effects
            </summary>
            <div className="mt-3 flex flex-wrap gap-2">
              {GUIDES.map((item) => (
                <button
                  key={item.app}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setGuideApp(item.app);
                    onEditingAppChange?.(item.app);
                  }}
                  className={`rounded-full border px-3 py-1.5 text-xs ${guideApp === item.app ? "border-gold text-gold" : "border-white/15 text-white/50"}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-white/50">
              {guide?.detail ??
                "Export your finished video in the app you used, then add it to this timeline. Your exported effects and audio come with it."}
            </p>
            <p className="mt-2 text-[10px] leading-relaxed text-white/35">
              H.264 MP4 is the most portable choice. Project timelines,
              plug-ins, and editable effect layers stay in their original app.
            </p>
            <div className="mt-3 flex items-center gap-4">
              <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                className="flex items-center gap-1 text-xs text-gold"
              >
                <FolderOpen className="h-3.5 w-3.5" /> Import exported video
              </button>
              {guide && (
                <a
                  href={guide.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] text-white/40 underline"
                >
                  Export help
                </a>
              )}
            </div>
          </details>
        </div>
        {!!clips.length && (
          <div className="shrink-0 border-t border-white/10 bg-black/20 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
            <div className="mb-2 flex justify-between text-[10px]">
              <p className="font-bold uppercase tracking-[0.18em] text-white/40">
                Timeline · {clips.length}/8 clips
              </p>
              <p className={duration > 180 ? "text-red-300" : "text-gold"}>
                {timeLabel(duration)} / 3:00
              </p>
            </div>
            <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
              {clips.map((clip, index) => (
                <div
                  key={clip.id}
                  className={`w-36 shrink-0 rounded-xl border p-2 ${selected?.id === clip.id ? "border-gold bg-gold/10" : "border-white/10 bg-white/[0.03]"}`}
                >
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setSelectedId(clip.id)}
                    aria-label={`Select clip ${index + 1}: ${clip.file.name}`}
                    className="block w-full text-left"
                  >
                    <p className="truncate text-[11px] text-white/80">
                      <span className="mr-1.5 font-bold text-gold">
                        {index + 1}
                      </span>
                      {clip.file.name}
                    </p>
                    <p className="mt-1 text-[10px] text-white/35">
                      {timeLabel(clipDuration(clip))} · {clip.speed}×
                    </p>
                  </button>
                  <div className="mt-2 flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy || index === 0}
                      aria-label={`Move clip ${index + 1} earlier`}
                      onClick={() => moveClip(index, index - 1)}
                      className="rounded p-1 text-white/55 disabled:opacity-20"
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || index === clips.length - 1}
                      aria-label={`Move clip ${index + 1} later`}
                      onClick={() => moveClip(index, index + 1)}
                      className="rounded p-1 text-white/55 disabled:opacity-20"
                    >
                      <ArrowRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Remove clip ${index + 1}`}
                      onClick={() => {
                        setClips((current) =>
                          current.filter((item) => item.id !== clip.id),
                        );
                        setDirty(true);
                      }}
                      className="ml-auto rounded p-1 text-white/40 hover:text-red-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                disabled={busy || clips.length >= MAX_STUDIO_CLIPS}
                onClick={() => inputRef.current?.click()}
                aria-label="Add more clips"
                className="flex min-h-20 w-16 shrink-0 items-center justify-center rounded-xl border border-dashed border-white/20 text-white/40 disabled:opacity-20"
              >
                <Plus className="h-5 w-5" />
              </button>
            </div>
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm"
          multiple
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            void importFiles(files);
          }}
        />
        {(phase === "rendering" || phase === "uploading") && (
          <div
            role="status"
            aria-live="polite"
            className="absolute inset-0 z-10 flex items-center justify-center bg-black/85 p-6 backdrop-blur"
          >
            <div className="w-full max-w-sm rounded-3xl border border-gold/20 bg-[#17130e] p-6 text-center">
              <Loader2 className="mx-auto mb-4 h-8 w-8 animate-spin text-gold" />
              <h3 className="font-syne text-xl font-semibold">
                {phase === "rendering"
                  ? "Making your cut."
                  : "Bringing it to IleOtaku."}
              </h3>
              <p className="mt-3 text-xs leading-relaxed text-white/45">
                {phase === "rendering"
                  ? "Keep this tab visible. Rendering takes about as long as your video. Your clips, text, and audio are being combined."
                  : "Uploading your finished video. It will be attached to your post when this completes."}
              </p>
              <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gold transition-all"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-gold">{progress}%</p>
              {phase === "rendering" && (
                <button
                  type="button"
                  onClick={() => controller.current?.abort()}
                  className="mt-5 text-xs text-white/50"
                >
                  Cancel export
                </button>
              )}
            </div>
          </div>
        )}
        {closeConfirm && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/85 p-5">
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="discard-clip-title"
              className="max-w-sm rounded-3xl border border-white/15 bg-[#17130e] p-6"
            >
              <h3
                id="discard-clip-title"
                className="font-syne text-lg font-bold"
              >
                Keep this cut?
              </h3>
              <p className="mt-2 text-sm text-white/50">
                Save your source clips and edits on this device to pick up
                later.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveEdit(true)}
                  className="btn-primary text-xs"
                >
                  Save and close
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  className="btn-ghost text-xs"
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={() => setCloseConfirm(false)}
                  className="px-2 text-xs text-white/50"
                >
                  Keep editing
                </button>
              </div>
            </div>
          </div>
        )}
        {!studioExportSupported() && (
          <p className="shrink-0 bg-red-400/10 px-4 py-2 text-xs text-red-200">
            This browser cannot render edits. Use Upload finished video in the
            composer.
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}

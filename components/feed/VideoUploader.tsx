"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Film, Loader2, Plus, Scissors, X } from "lucide-react";
import { uploadPostVideo, type UploadedVideo } from "@/lib/creatorFeed";
import { uploadImage } from "@/lib/cloudinary";
import { useAuth } from "@/hooks/useAuth";
import { MAX_EDITOR_SOURCE_BYTES } from "@/lib/videoEditor";
import type { EditingApp } from "@/types";
import type { exportClipProject } from "@/lib/browserVideoEditor";

const VideoClipEditor = dynamic(() => import("./VideoClipEditor"), { ssr: false, loading: () => <p className="p-6 text-center text-xs text-muted">Opening Clip Studio…</p> });
export interface VideoUploaderProps {
  value: UploadedVideo | null;
  onChange: (video: UploadedVideo | null) => void;
  onBusyChange?: (busy: boolean) => void;
  onEditingAppChange?: (app: EditingApp) => void;
}
const IMPORT_APPS: { id: EditingApp; name: string }[] = [
  { id: "capcut", name: "CapCut" }, { id: "alightmotion", name: "Alight Motion" }, { id: "aftereffects", name: "After Effects" },
];

export default function VideoUploader({ value, onChange, onBusyChange, onEditingAppChange }: VideoUploaderProps) {
  const { user } = useAuth();
  const [pendingFiles, setPendingFiles] = useState<File[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const busy = !!pendingFiles || uploading;
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  function choose(files: File[]) {
    if (!files.length || busy) return;
    if (files.length > 8) { toast.error("Choose up to 8 clips for one edit."); return; }
    if (files.reduce((sum, file) => sum + file.size, 0) > MAX_EDITOR_SOURCE_BYTES) { toast.error("Source clips together must be under 200 MB."); return; }
    setPendingFiles(files);
  }
  async function applyEdit(result: Awaited<ReturnType<typeof exportClipProject>>) {
    if (!user) throw new Error("Please sign in again.");
    setUploading(true); setProgress(0);
    try {
      let file = result.file;
      if (!file.type || file.type === "video/x-m4v") {
        const type = /\.webm$/i.test(file.name) ? "video/webm" : /\.mov$/i.test(file.name) ? "video/quicktime" : "video/mp4";
        file = new File([file], file.name, { type });
      }
      const [uploaded, cover] = await Promise.all([
        uploadPostVideo(user.uid, file, setProgress),
        uploadImage(new File([result.cover], "cover.jpg", { type: "image/jpeg" }), `feed/covers/${user.uid}`),
      ]);
      onChange({ ...uploaded, coverUrl: cover.secureUrl, duration: result.duration });
      setPendingFiles(null);
      toast.success("Your video is ready. Add a caption or soundtrack, then post.");
    } finally { setUploading(false); }
  }
  function pick(app?: EditingApp) {
    if (app) onEditingAppChange?.(app);
    fileInputRef.current?.click();
  }

  return (
    <div className="relative space-y-3" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); choose([...e.dataTransfer.files]); }}>
      {pendingFiles ? <VideoClipEditor files={pendingFiles} onCancel={() => { if (!uploading) setPendingFiles(null); }} onApply={applyEdit} /> : value ? (
        <div className="overflow-hidden rounded-2xl border border-bg4 bg-black">
          <video src={value.url} poster={value.coverUrl ?? value.posterUrl} className="max-h-[360px] w-full object-contain" controls muted playsInline />
          <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-bg2 p-3">
            <button type="button" onClick={() => pick()} className="flex items-center gap-2 text-xs text-gold"><Scissors className="h-3.5 w-3.5" /> Replace / edit clips</button>
            <button type="button" onClick={() => onChange(null)} aria-label="Remove video" className="flex items-center gap-1 text-xs text-muted"><X className="h-3.5 w-3.5" /> Remove</button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-gold/30 bg-gradient-to-br from-clay/10 via-bg2 to-bg p-5">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-gold/10"><Film className="h-5 w-5 text-gold" /></div>
          <h3 className="font-syne text-sm font-bold text-text">Make your next great clip</h3>
          <p className="mt-2 text-xs leading-relaxed text-muted">Trim, join, reorder, change speed, add text, and choose a cover before posting.</p>
          <button type="button" onClick={() => pick()} className="btn-primary mt-4 text-xs"><Plus className="h-4 w-4" /> Import clips</button>
          <div className="mt-4 border-t border-white/10 pt-3"><p className="mb-2 text-[10px] text-muted">Already edited elsewhere? Import the exported video.</p><div className="flex flex-wrap gap-1.5">{IMPORT_APPS.map(app => <button type="button" key={app.id} onClick={() => pick(app.id)} className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1.5 text-[10px] text-text hover:border-gold/40">{app.name}</button>)}</div></div>
          <p className="mt-3 text-[10px] leading-relaxed text-muted">MP4, MOV, WebM · up to 8 clips · 100 MB per source, 200 MB combined. Export H.264 MP4 from CapCut, Alight Motion or Adobe Media Encoder. Project files (.aep, .xml, etc.) need to be exported first.</p>
        </div>
      )}
      {uploading && <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-2xl bg-black/85 p-6 text-center" aria-live="polite"><Loader2 className="h-7 w-7 animate-spin text-gold" /><p className="text-sm text-ivory">Uploading your finished video… {progress}%</p><p className="text-xs text-white/50">Keep this page open until your video is ready.</p></div>}
      <input ref={fileInputRef} type="file" multiple accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.webm,.m4v" onChange={e => { choose([...(e.target.files ?? [])]); e.target.value = ""; }} className="hidden" />
    </div>
  );
}

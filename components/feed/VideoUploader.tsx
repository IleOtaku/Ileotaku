"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import toast from "react-hot-toast";
import { Clapperboard, Loader2, Upload, X } from "lucide-react";
import { uploadPostVideo, type UploadedVideo } from "@/lib/creatorFeed";
import { useAuth } from "@/hooks/useAuth";
import type { EditingApp } from "@/types";

const ClipStudio = dynamic(() => import("./ClipStudio"), {
  ssr: false,
  loading: () => (
    <p role="status" className="text-xs text-muted">
      Opening Clip Studio…
    </p>
  ),
});
export interface VideoUploaderProps {
  value: UploadedVideo | null;
  onChange: (video: UploadedVideo | null) => void;
  onBusyChange?: (busy: boolean) => void;
  onEditingAppChange?: (app: EditingApp) => void;
}

export default function VideoUploader({
  value,
  onChange,
  onBusyChange,
  onEditingAppChange,
}: VideoUploaderProps) {
  const { user } = useAuth();
  const [studioOpen, setStudioOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    onBusyChange?.(studioOpen || uploading);
    return () => onBusyChange?.(false);
  }, [studioOpen, uploading, onBusyChange]);

  async function upload(
    file: File,
    duration?: number,
    shortEdge?: number,
    progressCallback: (n: number) => void = setProgress,
  ) {
    if (!user) throw new Error("Please sign in to upload.");
    setUploading(true);
    setProgress(0);
    try {
      const type =
        file.type ||
        (/\.webm$/i.test(file.name)
          ? "video/webm"
          : /\.mov$/i.test(file.name)
            ? "video/quicktime"
            : "video/mp4");
      const normalized =
        file.type === type ? file : new File([file], file.name, { type });
      const video = await uploadPostVideo(
        user.uid,
        normalized,
        progressCallback,
      );
      if (mounted.current)
        onChange({
          ...video,
          ...(duration ? { duration } : {}),
          ...(shortEdge ? { sourceShortEdge: shortEdge } : {}),
        });
    } finally {
      if (mounted.current) setUploading(false);
    }
  }

  return (
    <div className="rounded-2xl border border-gold/20 bg-gradient-to-br from-gold/[0.07] to-transparent p-3 sm:p-4">
      <div className="mb-3 flex items-center gap-2">
        <Clapperboard className="h-4 w-4 text-gold" />
        <p className="font-syne text-sm font-semibold text-text">
          Make it your cut.
        </p>
      </div>
      {value && (
        <div className="relative mb-3 overflow-hidden rounded-xl bg-black">
          <video
            src={value.url}
            poster={value.posterUrl}
            controls
            playsInline
            preload="metadata"
            className="max-h-64 w-full object-contain"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => onChange(null)}
            aria-label="Remove attached video"
            className="absolute right-2 top-2 rounded-full bg-black/70 p-1.5 text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={uploading}
          onClick={() => setStudioOpen(true)}
          className="flex items-center gap-2 rounded-full bg-gold px-4 py-2 text-xs font-semibold text-bg disabled:opacity-40"
        >
          <Clapperboard className="h-4 w-4" />
          {value ? "Create a new edit" : "Open Clip Studio"}
        </button>
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          className="flex items-center gap-2 rounded-full border border-bg4 px-4 py-2 text-xs text-muted disabled:opacity-40"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Upload className="h-4 w-4" />
          )}{" "}
          Upload finished video
        </button>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-muted">
        Trim, split, arrange, add text and filters. Import exported videos from
        CapCut, Alight Motion, After Effects, and other editors.
      </p>
      {uploading && !studioOpen && (
        <p role="status" className="mt-2 text-xs text-gold">
          Uploading video… {progress}%
        </p>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.webm"
        className="hidden"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          try {
            await upload(file);
          } catch (error) {
            toast.error(
              error instanceof Error
                ? error.message
                : "Couldn't upload this video.",
            );
          }
        }}
      />
      {studioOpen && (
        <ClipStudio
          onClose={() => setStudioOpen(false)}
          onApply={upload}
          onEditingAppChange={onEditingAppChange}
        />
      )}
    </div>
  );
}

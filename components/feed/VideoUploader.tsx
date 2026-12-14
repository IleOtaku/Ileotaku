"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import toast from "react-hot-toast";
import { Clapperboard, Loader2, Upload, X } from "lucide-react";
import { uploadPostVideo, type UploadedVideo } from "@/lib/creatorFeed";
import { uploadImage } from "@/lib/cloudinary";
import { useAuth } from "@/hooks/useAuth";
import { VIDEO_LIMITS, formatLimitSeconds, limitHint, videoLimitFor, videoTier } from "@/lib/videoLimits";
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
  /** A clip made elsewhere (Duet/Stitch studio) to upload straight away. */
  initialFile?: { file: File; duration?: number };
}

export default function VideoUploader({
  value,
  onChange,
  onBusyChange,
  onEditingAppChange,
  initialFile,
}: VideoUploaderProps) {
  const { user, profile } = useAuth();
  const tier = videoTier(profile);
  const limit = videoLimitFor("feed", tier);
  const [studioOpen, setStudioOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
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
        tier,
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

  const initialHandled = useRef(false);
  useEffect(() => {
    if (!initialFile || initialHandled.current || value) return;
    initialHandled.current = true;
    void upload(initialFile.file, initialFile.duration).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : "Couldn't upload your video.");
    });
    // Upload the studio clip once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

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
            poster={value.coverUrl ?? value.posterUrl}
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
      {value && <div className="mb-3 flex gap-2 text-xs">
        <button type="button" disabled={uploading} onClick={() => coverInputRef.current?.click()} className="text-gold disabled:opacity-40">Choose cover image</button>
        {value.coverUrl && <button type="button" disabled={uploading} onClick={() => { const next = { ...value }; delete next.coverUrl; onChange(next); }} className="text-muted">Reset cover</button>}
      </div>}
      <input ref={coverInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={async event => {
        const file = event.target.files?.[0]; event.target.value = "";
        if (!file || !value || !user) return;
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) { toast.error("Choose a JPG, PNG or WebP image under 10 MB."); return; }
        setUploading(true);
        try { const cover = await uploadImage(file, `feed/${user.uid}/covers`); if (mounted.current) onChange({ ...value, coverUrl: cover.secureUrl }); }
        catch (error) { toast.error(error instanceof Error ? error.message : "Cover upload failed."); }
        finally { if (mounted.current) setUploading(false); }
      }} />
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
      <p className="mt-1 text-[11px] text-muted" data-testid="feed-video-limit">
        {limitHint(limit)}{tier === "free" ? ` (${formatLimitSeconds(VIDEO_LIMITS.feed.platinum.maxSeconds)} with Platinum, ${formatLimitSeconds(VIDEO_LIMITS.feed.oba.maxSeconds)} with Oba)` : ""}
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

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Circle, Loader2, RotateCcw, Square, X } from "lucide-react";
import type { CreatorPost } from "@/types";

export type RemixMode = "duet" | "stitch";

export interface RemixStudioProps {
  post: CreatorPost;
  mode: RemixMode;
  onClose: () => void;
  /** The finished clip, ready to post. */
  onDone: (file: File, durationSeconds: number) => void;
}

const W = 720;
const H = 1280;
const MAX_DUET_SECONDS = 60;
const MAX_STITCH_CLIP = 5;
const MAX_STITCH_REPLY = 30;

/** Draws `source` into the box, scaled to fit (contain) or to fill (cover), optionally mirrored. */
function drawInto(ctx: CanvasRenderingContext2D, source: HTMLVideoElement, x: number, y: number, w: number, h: number, mode: "contain" | "cover", mirror = false) {
  const sw = source.videoWidth;
  const sh = source.videoHeight;
  if (!sw || !sh) return;
  const scale = mode === "contain" ? Math.min(w / sw, h / sh) : Math.max(w / sw, h / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  if (mirror) {
    ctx.translate(x + w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(source, (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  } else {
    ctx.drawImage(source, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }
  ctx.restore();
}

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * TikTok-style Duet and Stitch, recorded in the browser. Everything is drawn onto one 720×1280 canvas,
 * so the preview is exactly what gets recorded: Duet puts the original on the left and your camera on the
 * right while both play; Stitch plays up to 5 seconds of the original, then your camera. The original's
 * sound and your mic are mixed into the recording (the original also plays to you, so use headphones).
 */
export default function RemixStudio({ post, mode, onClose, onDone }: RemixStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const originalRef = useRef<HTMLVideoElement>(null);
  const cameraRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const phaseRef = useRef<"original" | "camera">(mode === "duet" ? "camera" : "original");
  const startedAtRef = useRef(0);
  const rafRef = useRef(0);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<{ url: string; file: File; seconds: number } | null>(null);
  const [originalDuration, setOriginalDuration] = useState(post.videoDuration ?? 0);
  const [stitchStart, setStitchStart] = useState(0);
  const [stitchLength, setStitchLength] = useState(MAX_STITCH_CLIP);

  // Camera + microphone.
  useEffect(() => {
    let cancelled = false;
    const media = navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      : () => Promise.reject(new Error("unsupported"));
    media({ video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 1280 } }, audio: { echoCancellation: true, noiseSuppression: true } })
      .then((stream) => {
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        const cam = cameraRef.current;
        if (cam) { cam.srcObject = stream; void cam.play().catch(() => {}); }
        setReady(true);
      })
      .catch((e: unknown) => setError(e instanceof Error && e.message === "unsupported" ? "Your browser can't record video here." : "Allow camera and microphone access to record."));
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  // Live canvas: the preview and the recording are the same pixels.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const draw = () => {
      const original = originalRef.current;
      const camera = cameraRef.current;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      if (mode === "duet") {
        if (original) drawInto(ctx, original, 0, 0, W / 2, H, "contain");
        if (camera) drawInto(ctx, camera, W / 2, 0, W / 2, H, "cover", true);
        ctx.fillStyle = "rgba(255,255,255,0.25)";
        ctx.fillRect(W / 2 - 1, 0, 2, H);
      } else if (phaseRef.current === "original") {
        if (original) drawInto(ctx, original, 0, 0, W, H, "contain");
      } else if (camera) {
        drawInto(ctx, camera, 0, 0, W, H, "cover", true);
      }
      if (recorderRef.current?.state === "recording") setElapsed((performance.now() - startedAtRef.current) / 1000);
      rafRef.current = requestAnimationFrame(draw);
    };
    rafRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafRef.current);
  }, [mode]);

  // Stitch setup: show the chosen moment while picking it.
  useEffect(() => {
    if (mode !== "stitch" || recording || result) return;
    const original = originalRef.current;
    if (original && Number.isFinite(original.duration)) original.currentTime = stitchStart;
  }, [mode, stitchStart, recording, result]);

  const audioGraph = useCallback(() => {
    if (audioRef.current) return audioRef.current;
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    const original = originalRef.current;
    if (original) {
      const source = ctx.createMediaElementSource(original);
      source.connect(dest);
      source.connect(ctx.destination); // so you can hear what you're reacting to
    }
    const mic = streamRef.current?.getAudioTracks()[0];
    if (mic) ctx.createMediaStreamSource(new MediaStream([mic])).connect(dest); // recorded, never played back
    audioRef.current = { ctx, dest };
    return audioRef.current;
  }, []);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    originalRef.current?.pause();
    setRecording(false);
  }, []);

  async function start() {
    const canvas = canvasRef.current;
    const original = originalRef.current;
    if (!canvas || !original || !streamRef.current) return;
    const mimeType = pickMimeType();
    if (!mimeType) { setError("Your browser can't record video here."); return; }
    const { ctx, dest } = audioGraph();
    await ctx.resume().catch(() => {});
    const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 });
    chunksRef.current = [];
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
    recorder.onstop = () => {
      const type = mimeType.split(";")[0];
      const blob = new Blob(chunksRef.current, { type });
      const seconds = Math.max(1, Math.round((performance.now() - startedAtRef.current) / 100) / 10);
      if (blob.size < 2048) { toast.error("That recording didn't work. Try again."); return; }
      const file = new File([blob], `${mode}-${post.id}.${type.endsWith("mp4") ? "mp4" : "webm"}`, { type });
      setResult({ url: URL.createObjectURL(blob), file, seconds });
    };
    recorderRef.current = recorder;

    if (mode === "duet") {
      original.currentTime = 0;
      phaseRef.current = "camera";
    } else {
      original.currentTime = stitchStart;
      phaseRef.current = "original";
    }
    original.muted = false;
    await original.play().catch(() => {});
    recorder.start(250);
    startedAtRef.current = performance.now();
    setElapsed(0);
    setRecording(true);
  }

  // Duet ends with the original (or at the cap); Stitch switches from the clip to the camera.
  useEffect(() => {
    if (!recording) return;
    const original = originalRef.current;
    if (mode === "duet") {
      if (elapsed >= Math.min(MAX_DUET_SECONDS, originalDuration || MAX_DUET_SECONDS) || original?.ended) stop();
    } else if (phaseRef.current === "original" && original && (original.currentTime >= stitchStart + stitchLength || original.ended)) {
      original.pause();
      phaseRef.current = "camera";
    } else if (phaseRef.current === "camera" && elapsed >= stitchLength + MAX_STITCH_REPLY) {
      stop();
    }
  }, [elapsed, recording, mode, originalDuration, stitchStart, stitchLength, stop]);

  useEffect(() => () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    void audioRef.current?.ctx.close().catch(() => {});
  }, []);

  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url); }, [result]);

  function retake() {
    setResult(null);
    setElapsed(0);
    phaseRef.current = mode === "duet" ? "camera" : "original";
  }

  const limit = mode === "duet" ? Math.min(MAX_DUET_SECONDS, originalDuration || MAX_DUET_SECONDS) : stitchLength + MAX_STITCH_REPLY;
  const handle = post.handle ? `@${post.handle}` : post.displayName;

  return (
    <div className="fixed inset-0 z-[220] flex flex-col bg-black text-white" role="dialog" aria-label={mode === "duet" ? "Duet" : "Stitch"}>
      <div className="flex items-center justify-between px-4 py-3">
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-white/10"><X className="h-5 w-5" /></button>
        <p className="font-syne text-sm font-semibold">{mode === "duet" ? "Duet" : "Stitch"} with {handle}</p>
        <span className="w-8 font-mono text-xs tabular-nums text-white/70">{recording ? clock(elapsed) : ""}</span>
      </div>

      {/* Hidden sources the canvas draws from. */}
      <video ref={originalRef} src={post.videoUrl} crossOrigin="anonymous" playsInline preload="auto" className="hidden"
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d)) setOriginalDuration(d); }} />
      <video ref={cameraRef} muted playsInline className="hidden" />

      <div className="relative mx-auto flex min-h-0 w-full max-w-md flex-1 items-center justify-center">
        {result && (
          <video src={result.url} controls autoPlay loop playsInline className="max-h-full max-w-full rounded-2xl" data-testid="remix-result" />
        )}
        {/* Stays mounted so drawing keeps going after a retake. */}
        <canvas ref={canvasRef} width={W} height={H} className={`max-h-full max-w-full rounded-2xl bg-[#111] ${result ? "hidden" : ""}`} data-testid="remix-canvas" />
        {!ready && !error && !result && (
          <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-white/70" /></div>
        )}
        {error && <p role="alert" className="absolute inset-x-6 top-1/2 -translate-y-1/2 rounded-xl bg-black/80 p-4 text-center font-noto text-sm">{error}</p>}
        {recording && (
          <div className="absolute inset-x-6 bottom-3 h-1 overflow-hidden rounded-full bg-white/25">
            <div className="h-full bg-clay" style={{ width: `${Math.min(100, (elapsed / limit) * 100)}%` }} />
          </div>
        )}
      </div>

      <div className="px-5 pb-6 pt-3" style={{ paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))" }}>
        {result ? (
          <div className="mx-auto flex max-w-md gap-3">
            <button type="button" onClick={retake} className="flex flex-1 items-center justify-center gap-2 rounded-full border border-white/25 py-3 font-syne text-sm font-semibold">
              <RotateCcw className="h-4 w-4" /> Retake
            </button>
            <button type="button" onClick={() => onDone(result.file, result.seconds)} className="flex-1 rounded-full bg-clay py-3 font-syne text-sm font-semibold text-white">
              Next
            </button>
          </div>
        ) : (
          <div className="mx-auto flex max-w-md flex-col items-center gap-4">
            {mode === "stitch" && !recording && (
              <div className="w-full rounded-2xl bg-white/5 p-3">
                <label className="flex items-center justify-between font-noto text-xs text-white/80">
                  <span>Clip starts at {clock(stitchStart)}</span>
                  <span>{stitchLength}s from {handle}</span>
                </label>
                <input type="range" aria-label="Where the stitched clip starts" min={0} max={Math.max(0, Math.floor((originalDuration || 0) - 1))} step={0.5}
                  value={stitchStart} onChange={(e) => setStitchStart(Number(e.target.value))} className="mt-2 w-full accent-clay" />
                <div className="mt-2 flex gap-1.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" onClick={() => setStitchLength(n)} aria-pressed={stitchLength === n}
                      className={`flex-1 rounded-full py-1.5 font-mono text-xs ${stitchLength === n ? "bg-white text-black" : "bg-white/10"}`}>{n}s</button>
                  ))}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => (recording ? stop() : void start())}
              disabled={!ready || !!error}
              aria-label={recording ? "Stop recording" : "Start recording"}
              className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white/80 disabled:opacity-40"
            >
              {recording ? <Square className="h-8 w-8 fill-clay text-clay" /> : <Circle className="h-14 w-14 fill-clay text-clay" />}
            </button>
            <p className="text-center font-noto text-[11px] text-white/60">
              {mode === "duet" ? "The original plays beside you. Headphones keep its sound out of your mic." : "The clip plays first, then it's your turn."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

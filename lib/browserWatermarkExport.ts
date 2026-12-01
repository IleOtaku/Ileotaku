/** Browser-side export: used for posts whose soundtrack is someone else's sound (it has to be mixed
 * in), and as the fallback when Cloudinary can't render. Plays the video in real time and records
 * the canvas (ÍléOtaku icon + wordmark + @handle baked into each frame) plus the audio.
 *
 * File format matters for phones: MediaRecorder writes "streaming" files with no total length, and
 * many phone galleries then play only the first second or two. So WebM is preferred (Chromium,
 * Firefox) and its real duration is written into the header afterwards (lib/studioWebm.ts); MP4 is
 * used only where WebM recording isn't available (Safari), recorded as one piece rather than in
 * timed fragments. Leaving the page mid-export stops it with an error instead of saving a cut file.
 */
import { finalizeStudioWebm } from "./studioWebm";

const MAX_EXPORT_SECONDS = 180;
export interface ExportSoundtrack { url?: string; start?: number; end?: number }

function waitMedia(el: HTMLMediaElement, event: string): Promise<void> {
  // Cached tracks may have fired loadedmetadata before a listener is attached.
  if (event === "loadedmetadata" && el.readyState >= HTMLMediaElement.HAVE_METADATA) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => { cleanup(); reject(new Error("Media timed out during export.")); }, 25000);
    function cleanup() { window.clearTimeout(timeout); el.removeEventListener(event, ok); el.removeEventListener("error", fail); }
    function ok() { cleanup(); resolve(); }
    function fail() { cleanup(); reject(new Error("Media failed to load for watermark export.")); }
    el.addEventListener(event, ok, { once: true });
    el.addEventListener("error", fail, { once: true });
  });
}

export async function exportVideoInBrowser(
  url: string,
  filename: string,
  sound?: ExportSoundtrack,
  handle?: string,
  onProgress?: (message: string) => void,
): Promise<void> {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement.prototype.captureStream !== "function") {
    throw new Error("This browser does not support local video watermarking.");
  }
  const formats = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4"];
  const mimeType = formats.find(t => MediaRecorder.isTypeSupported(t));
  if (!mimeType) throw new Error("No supported video recording format.");
  const video = document.createElement("video");
  video.crossOrigin = "anonymous"; // never taint the canvas
  video.preload = "auto";
  video.playsInline = true;
  // Audio is routed solely into MediaStreamDestination below, not to speakers.
  // Muting the element itself could mute what the recorder captures.
  video.muted = false;
  video.src = url;
  const icon = new Image();
  icon.crossOrigin = "anonymous";
  // Attach listeners before setting src to handle fast cached image loads.
  const iconReady = new Promise<void>((resolve, reject) => {
    icon.onload = () => resolve();
    icon.onerror = () => reject(new Error("Could not load ÍléOtaku brand icon."));
  });
  icon.src = "/icon.png";
  let soundEl: HTMLAudioElement | null = null;
  let audioContext: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let frame = 0;
  try {
    await Promise.all([
      video.readyState >= HTMLMediaElement.HAVE_METADATA ? Promise.resolve() : waitMedia(video, "loadedmetadata"),
      icon.complete && icon.naturalWidth > 0 ? Promise.resolve() : iconReady,
    ]);
    if (!Number.isFinite(video.duration) || video.duration <= 0 || video.duration > MAX_EXPORT_SECONDS) {
      throw new Error("This clip is too long for browser export. Retry using the supported video encoder.");
    }
    const canvas = document.createElement("canvas");
    const originalW = video.videoWidth, originalH = video.videoHeight;
    if (!originalW || !originalH) throw new Error("Video has no readable frames.");
    const scale = Math.min(1, 1080 / Math.max(originalW, originalH));
    canvas.width = Math.max(2, Math.round(originalW * scale));
    canvas.height = Math.max(2, Math.round(originalH * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Video watermark canvas is unavailable.");
    const render = () => {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) context.drawImage(video, 0, 0, canvas.width, canvas.height);
      else { context.fillStyle = "#000"; context.fillRect(0, 0, canvas.width, canvas.height); }
      const unit = Math.max(0.5, Math.min(canvas.width / 720, canvas.height / 1280));
      const imageSize = Math.max(25, Math.round(54 * unit));
      const xMargin = Math.round(22 * unit);
      const yMargin = Math.round(28 * unit);
      const textSize = Math.max(12, Math.round(17 * unit));
      const captionY = canvas.height - yMargin;
      const right = Math.floor(video.currentTime / 5) % 2 === 1;
      const anchorX = right ? canvas.width - xMargin - imageSize / 2 : xMargin + imageSize / 2;
      context.save();
      context.globalAlpha = 0.87;
      context.shadowColor = "rgba(0,0,0,0.85)";
      context.shadowBlur = 5 * unit;
      context.shadowOffsetY = 2 * unit;
      const at = handle ? `@${handle.replace(/^@/, "").replace(/[^A-Za-z0-9_.]/g, "").slice(0, 30)}` : "";
      const handleSize = Math.max(11, Math.round(14 * unit));
      const nameY = at ? captionY - handleSize - 4 * unit : captionY;
      const iconTop = nameY - textSize - imageSize - 8 * unit;
      context.drawImage(icon, anchorX - imageSize / 2, iconTop, imageSize, imageSize);
      context.globalAlpha = 0.95;
      context.textAlign = "center";
      context.textBaseline = "alphabetic";
      context.font = `700 ${textSize}px Arial, sans-serif`;
      const label = "ÍLÉOTAKU";
      const maxWidth = Math.max(80, 115 * unit);
      context.lineWidth = Math.max(2, 3 * unit);
      context.strokeStyle = "rgba(0,0,0,0.6)";
      context.strokeText(label, anchorX, nameY, maxWidth);
      context.fillStyle = "#fff";
      context.fillText(label, anchorX, nameY, maxWidth);
      if (at.length > 1) {
        context.font = `700 ${handleSize}px Arial, sans-serif`;
        context.strokeText(at, anchorX, captionY, maxWidth * 1.4);
        context.fillText(at, anchorX, captionY, maxWidth * 1.4);
      }
      context.restore();
      if (!video.ended && !video.paused) frame = requestAnimationFrame(render);
    };
    stream = canvas.captureStream(30);
    // Draw before recording, too, so frame 0 already carries the watermark.
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    render();
    audioContext = new AudioContext();
    const destination = audioContext.createMediaStreamDestination();
    const videoSource = audioContext.createMediaElementSource(video);
    const movieAudio = audioContext.createGain();
    movieAudio.gain.value = sound?.url ? 0 : 1;
    videoSource.connect(movieAudio).connect(destination);
    if (sound?.url) {
      soundEl = document.createElement("audio");
      soundEl.crossOrigin = "anonymous";
      soundEl.src = sound.url;
      soundEl.preload = "auto";
      await waitMedia(soundEl, "loadedmetadata");
      soundEl.currentTime = Math.max(0, sound.start ?? 0);
      const soundSource = audioContext.createMediaElementSource(soundEl);
      soundSource.connect(destination);
      const start = Math.max(0, sound.start ?? 0);
      const end = Math.max(start + 0.25, sound.end ?? soundEl.duration);
      video.addEventListener("timeupdate", () => {
        if (!soundEl || !Number.isFinite(soundEl.duration)) return;
        if (soundEl.currentTime >= end - 0.05) soundEl.currentTime = start;
        const segmentDuration = end - start;
        const expected = start + video.currentTime % segmentDuration;
        if (Math.abs(soundEl.currentTime - expected) > 0.5) soundEl.currentTime = expected;
      });
    }
    await audioContext.resume();
    destination.stream.getAudioTracks().forEach(track => stream!.addTrack(track));
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 });
    const finished = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onerror = () => reject(new Error("This browser failed to encode the watermarked video."));
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size < 1024) reject(new Error("Video watermark recording is empty."));
        else resolve(blob);
      };
    });
    const isWebm = mimeType.startsWith("video/webm");
    // WebM can stream in chunks (memory-friendly); MP4 is recorded as one piece so it isn't fragmented.
    if (isWebm) recorder.start(1000);
    else recorder.start();
    const startedAt = performance.now();
    const total = video.duration;
    const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
    let progressTimer = 0;
    try {
      await video.play();
      if (soundEl) await soundEl.play();
      render();
      progressTimer = window.setInterval(() => {
        onProgress?.(`Saving video ${fmt(video.currentTime)} / ${fmt(total)}. Keep this screen open.`);
      }, 500);
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error("Video export timed out.")), (total + 25) * 1000);
        const onHidden = () => {
          if (document.visibilityState === "hidden") {
            clearTimeout(timeout);
            reject(new Error("The download stopped because you left the screen. Try again and keep it open."));
          }
        };
        document.addEventListener("visibilitychange", onHidden);
        // The browser paused it (another app took the audio, a call came in): don't save a partial file.
        const onPause = () => {
          if (!video.ended) {
            clearTimeout(timeout);
            reject(new Error("The video stopped playing before the end, so the download was cancelled. Try again."));
          }
        };
        video.addEventListener("pause", onPause);
        video.addEventListener("ended", () => { clearTimeout(timeout); document.removeEventListener("visibilitychange", onHidden); video.removeEventListener("pause", onPause); resolve(); }, { once: true });
        video.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("Video playback failed.")); }, { once: true });
      });
    } finally {
      window.clearInterval(progressTimer);
      if (recorder.state !== "inactive") recorder.stop();
    }
    let blob = await finished;
    // Write the real length into the WebM header so every player shows and plays all of it.
    if (isWebm) {
      onProgress?.("Finishing the video…");
      const elapsedMs = Math.max(total * 1000, performance.now() - startedAt);
      blob = await finalizeStudioWebm(blob, elapsedMs).catch(() => blob);
    }
    const extension = mimeType.startsWith("video/mp4") ? "mp4" : "webm";
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl; a.download = `${filename}_ileotaku.${extension}`;
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
  } finally {
    cancelAnimationFrame(frame);
    video.pause();
    soundEl?.pause();
    stream?.getTracks().forEach(t => t.stop());
    if (audioContext) await audioContext.close().catch(() => {});
    video.removeAttribute("src"); video.load();
    if (soundEl) { soundEl.removeAttribute("src"); soundEl.load(); }
  }
}

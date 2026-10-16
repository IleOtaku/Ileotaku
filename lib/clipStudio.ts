/** One edit model drives both the preview and the encoded upload. */
export type ClipFilter = "original" | "vivid" | "cinema" | "mono" | "warm";
export type ClipAspect = "9:16" | "1:1" | "16:9";
export interface StudioClip {
  id: string;
  file: File;
  url: string;
  duration: number;
  start: number;
  end: number;
  speed: number;
  volume: number;
  filter: ClipFilter;
  text: string;
  textPosition: "top" | "center" | "bottom";
}
export interface StudioSettings {
  aspect: ClipAspect;
  fit: "cover" | "contain";
  resolution: 720 | 1080;
}
export const MAX_STUDIO_CLIPS = 8;
export const MAX_STUDIO_SECONDS = 180;
export const CLIP_FILTERS: Record<ClipFilter, string> = {
  original: "none",
  vivid: "saturate(1.45) contrast(1.08)",
  cinema: "saturate(0.75) contrast(1.18)",
  mono: "grayscale(1)",
  warm: "sepia(0.3) saturate(1.15)",
};

export function clipDuration(
  clip: Pick<StudioClip, "start" | "end" | "speed">,
) {
  return (clip.end - clip.start) / clip.speed;
}
export function projectDuration(
  clips: Pick<StudioClip, "start" | "end" | "speed">[],
) {
  return clips.reduce((sum, clip) => sum + clipDuration(clip), 0);
}
export function outputSize(aspect: ClipAspect, shortEdge: number) {
  return aspect === "9:16"
    ? { width: shortEdge, height: Math.round((shortEdge * 16) / 9 / 2) * 2 }
    : aspect === "16:9"
      ? { width: Math.round((shortEdge * 16) / 9 / 2) * 2, height: shortEdge }
      : { width: shortEdge, height: shortEdge };
}

export function validateProject(clips: StudioClip[]) {
  if (!clips.length || clips.length > MAX_STUDIO_CLIPS)
    throw new Error("Choose between 1 and 8 clips.");
  for (const clip of clips) {
    if (
      ![clip.start, clip.end, clip.duration, clip.speed, clip.volume].every(
        Number.isFinite,
      ) ||
      clip.start < 0 ||
      clip.end > clip.duration + 0.05 ||
      clip.end - clip.start < 0.25 ||
      ![0.5, 1, 1.5, 2].includes(clip.speed) ||
      clip.volume < 0 ||
      clip.volume > 1
    )
      throw new Error("A clip has an invalid trim, speed, or volume.");
  }
  if (projectDuration(clips) > MAX_STUDIO_SECONDS + 0.01)
    throw new Error(
      "Trim your timeline to 3 minutes or less before exporting.",
    );
}

export function splitClip(
  clip: StudioClip,
  at: number,
  secondId: string,
): [StudioClip, StudioClip] {
  if (at - clip.start < 0.25 || clip.end - at < 0.25)
    throw new Error("Leave at least 0.25 seconds on both sides of the split.");
  return [
    { ...clip, end: at },
    { ...clip, id: secondId, start: at },
  ];
}

export function validateClipFile(file: Pick<File, "name" | "type" | "size">) {
  if (
    !/\.(mp4|mov|webm|m4v)$/i.test(file.name) ||
    (file.type &&
      !["video/mp4", "video/webm", "video/quicktime", "video/x-m4v"].includes(
        file.type,
      ))
  )
    throw new Error(
      "Import an exported MP4, MOV, or WebM video. Editor project files (.aep, XML, JSON, or project packages) need to be exported as video first.",
    );
  if (file.size <= 0 || file.size > 100 * 1024 * 1024)
    throw new Error("Each source video must be under 100 MB.");
}

function waitForMedia(
  video: HTMLVideoElement,
  event: string,
  signal?: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const clean = () => {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener("error", fail);
      signal?.removeEventListener("abort", abort);
    };
    const ready = () => {
      clean();
      resolve();
    };
    const fail = () => {
      clean();
      reject(
        new Error(
          "This video could not be decoded. Export an H.264 MP4 from your editor and try again.",
        ),
      );
    };
    const abort = () => {
      clean();
      reject(new DOMException("Export cancelled", "AbortError"));
    };
    const timer = window.setTimeout(() => {
      clean();
      reject(new Error("Video loading timed out."));
    }, 20000);
    video.addEventListener(event, ready, { once: true });
    video.addEventListener("error", fail, { once: true });
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}

export async function readStudioClip(file: File): Promise<StudioClip> {
  validateClipFile(file);
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "metadata";
  video.playsInline = true;
  try {
    const ready = waitForMedia(video, "loadedmetadata");
    video.src = url;
    await ready;
    // MediaRecorder WebM can omit a duration; seeking to its end forces a duration probe.
    if (!Number.isFinite(video.duration)) {
      const seeked = waitForMedia(video, "seeked");
      video.currentTime = 1e10;
      await seeked;
    }
    const duration = Number.isFinite(video.duration)
      ? video.duration
      : video.currentTime;
    if (
      !Number.isFinite(duration) ||
      duration < 0.25 ||
      !video.videoWidth ||
      !video.videoHeight
    )
      throw new Error("This video has no playable frames.");
    return {
      id: crypto.randomUUID(),
      file,
      url,
      duration,
      start: 0,
      end: Math.min(duration, 60),
      speed: 1,
      volume: 1,
      filter: "original",
      text: "",
      textPosition: "bottom",
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

/** Preview and export share this exact canvas drawing routine. */
export function drawClipFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  clip: StudioClip,
  settings: StudioSettings,
) {
  const { width, height } = ctx.canvas;
  ctx.filter = "none";
  ctx.fillStyle = "#080706";
  ctx.fillRect(0, 0, width, height);
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
  const scale =
    settings.fit === "cover"
      ? Math.max(width / video.videoWidth, height / video.videoHeight)
      : Math.min(width / video.videoWidth, height / video.videoHeight);
  const w = video.videoWidth * scale,
    h = video.videoHeight * scale;
  ctx.save();
  ctx.filter = CLIP_FILTERS[clip.filter];
  ctx.drawImage(video, (width - w) / 2, (height - h) / 2, w, h);
  ctx.restore();
  if (!clip.text.trim()) return;
  ctx.save();
  const fontSize = Math.round(width * 0.055);
  ctx.font = `700 ${fontSize}px Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines: string[] = [];
  let line = "";
  for (const word of clip.text.trim().slice(0, 100).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width * 0.82 && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, 4),
    lineHeight = fontSize * 1.35;
  const y =
    clip.textPosition === "top"
      ? height * 0.16
      : clip.textPosition === "center"
        ? height * 0.5
        : height * 0.78;
  const boxHeight = shown.length * lineHeight + fontSize * 0.6;
  ctx.fillStyle = "rgba(0,0,0,0.62)";
  ctx.fillRect(width * 0.06, y - boxHeight / 2, width * 0.88, boxHeight);
  ctx.fillStyle = "#fff";
  shown.forEach((text, i) =>
    ctx.fillText(
      text,
      width / 2,
      y + (i - (shown.length - 1) / 2) * lineHeight,
      width * 0.82,
    ),
  );
  ctx.restore();
}

export function studioExportSupported() {
  return (
    typeof MediaRecorder !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function" &&
    typeof AudioContext !== "undefined"
  );
}

/** Encodes prepared clips into one continuous video and original-audio recording. */
export async function renderClipProject(
  clips: StudioClip[],
  settings: StudioSettings,
  onProgress: (progress: number) => void,
  signal: AbortSignal,
): Promise<File> {
  validateProject(clips);
  if (!studioExportSupported())
    throw new Error(
      "This browser cannot render edits. Use Upload finished video, or open Clip Studio in a supported browser.",
    );
  if (document.visibilityState === "hidden")
    throw new Error("Keep this tab visible while your video exports.");
  const mimeType = [
    "video/mp4;codecs=avc1.42E028,mp4a.40.2",
    "video/webm;codecs=vp8,opus",
    "video/mp4",
    "video/webm",
  ].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType)
    throw new Error("This browser has no supported video encoder.");
  const canvas = document.createElement("canvas");
  Object.assign(canvas, outputSize(settings.aspect, settings.resolution));
  const ctx = canvas.getContext("2d", {
    alpha: false,
    willReadFrequently: true,
  });
  if (!ctx) throw new Error("Video canvas is unavailable.");
  if (!("filter" in ctx) && clips.some((clip) => clip.filter !== "original"))
    throw new Error(
      "This browser cannot export filters. Use Original or another browser.",
    );
  let video = document.createElement("video");
  video.preload = "auto";
  video.playsInline = true;
  const audio = new AudioContext();
  const destination = audio.createMediaStreamDestination();
  const prepared: {
    video: HTMLVideoElement;
    source: MediaElementAudioSourceNode;
    gain: GainNode;
  }[] = [];
  const stream = canvas.captureStream(30);
  const canvasTrack =
    stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  const captureFrame = () => {
    // Commit pixels before capture so a short clip cut cannot reuse an old GPU frame.
    ctx.getImageData(0, 0, 1, 1);
    canvasTrack.requestFrame?.();
  };
  destination.stream
    .getAudioTracks()
    .forEach((track) => stream.addTrack(track));
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: settings.resolution === 1080 ? 4_000_000 : 2_500_000,
      audioBitsPerSecond: 128000,
    });
  } catch {
    stream.getTracks().forEach((track) => track.stop());
    await audio.close().catch(() => {});
    throw new Error(
      "This browser couldn't start the video encoder. Use Upload finished video or try another browser.",
    );
  }
  const chunks: Blob[] = [];
  let bytes = 0,
    frame = 0,
    failure: Error | null = null,
    hidden = false;
  const visibility = () => {
    if (document.visibilityState === "hidden") hidden = true;
  };
  document.addEventListener("visibilitychange", visibility);
  const finished = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (event) => {
      if (event.data.size) {
        chunks.push(event.data);
        bytes += event.data.size;
      }
      if (bytes > 100 * 1024 * 1024) {
        failure = new Error(
          "This export exceeds 100 MB. Choose 720p or a shorter timeline.",
        );
        if (recorder.state !== "inactive") recorder.stop();
      }
    };
    recorder.onerror = () => {
      failure = new Error(
        "Video encoding failed. Your edit is still available to retry.",
      );
      reject(failure);
    };
    recorder.onstop = () =>
      resolve(new Blob(chunks, { type: mimeType.split(";")[0] }));
  });
  void finished.catch(() => {});
  try {
    await audio.resume();
    // Prepare each first frame before recording. Keeping one uninterrupted
    // recording avoids pause/resume timestamp drift between video and audio.
    for (const clip of clips) {
      signal.throwIfAborted();
      video = document.createElement("video");
      video.preload = "auto";
      video.playsInline = true;
      const loaded = waitForMedia(video, "loadedmetadata", signal);
      video.src = clip.url;
      await loaded;
      if (clip.start > 0) {
        const seeked = waitForMedia(video, "seeked", signal);
        video.currentTime = clip.start;
        await seeked;
      }
      if (video.readyState < 2) await waitForMedia(video, "loadeddata", signal);
      video.playbackRate = clip.speed;
      const source = audio.createMediaElementSource(video),
        gain = audio.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(destination);
      prepared.push({ video, source, gain });
    }
    const total = projectDuration(clips);
    let elapsed = 0;
    for (let index = 0; index < clips.length; index++) {
      const clip = clips[index];
      video = prepared[index].video;
      const gain = prepared[index].gain;
      signal.throwIfAborted();
      if (hidden)
        throw new Error(
          "Export paused because you left this tab. Keep it visible and retry; your edit is preserved.",
        );
      gain.gain.value = clip.volume;
      drawClipFrame(ctx, video, clip, settings);
      if (recorder.state === "inactive") {
        recorder.start(500);
        captureFrame();
      }
      await video.play();
      await new Promise<void>((resolve, reject) => {
        const started = performance.now();
        const clean = () => {
          clearTimeout(timeout);
          signal.removeEventListener("abort", abort);
          document.removeEventListener("visibilitychange", onVisibility);
        };
        const fail = (error: Error) => {
          clean();
          cancelAnimationFrame(frame);
          reject(error);
        };
        const abort = () =>
          fail(new DOMException("Export cancelled", "AbortError"));
        const onVisibility = () => {
          if (document.visibilityState === "hidden")
            fail(
              new Error(
                "Keep this tab visible while exporting. Your edit is preserved.",
              ),
            );
        };
        const timeout = window.setTimeout(
          () => fail(new Error("Video playback stalled. Please retry.")),
          (clipDuration(clip) + 20) * 1000,
        );
        signal.addEventListener("abort", abort, { once: true });
        document.addEventListener("visibilitychange", onVisibility);
        const tick = () => {
          if (
            signal.aborted ||
            hidden ||
            failure ||
            video.error ||
            performance.now() - started > (clipDuration(clip) + 20) * 1000
          ) {
            fail(
              failure ??
                (signal.aborted
                  ? new DOMException("Export cancelled", "AbortError")
                  : new Error(
                      hidden
                        ? "Keep this tab visible while exporting. Your edit is preserved."
                        : "Video playback stalled. Please retry.",
                    )),
            );
            return;
          }
          drawClipFrame(ctx, video, clip, settings);
          captureFrame();
          onProgress(
            Math.min(
              99,
              Math.round(
                ((elapsed + (video.currentTime - clip.start) / clip.speed) /
                  total) *
                  100,
              ),
            ),
          );
          if (video.ended || video.currentTime >= clip.end - 0.025) {
            video.pause();
            clean();
            resolve();
            return;
          }
          frame = requestAnimationFrame(tick);
        };
        tick();
      });
      gain.gain.value = 0;
      elapsed += clipDuration(clip);
    }
    // Give the encoder its final requested frame before stopping the stream.
    captureFrame();
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    signal.throwIfAborted();
    if (recorder.state !== "inactive") recorder.stop();
    let blob = await finished;
    if (failure) throw failure;
    if (blob.size === 0)
      throw new Error("The video export was empty. Please retry.");
    // MediaRecorder's streaming WebM omits duration metadata. Add it before
    // upload so seeking works even when a player uses the original rendition.
    if (blob.type === "video/webm") {
      const { finalizeStudioWebm } = await import("./studioWebm");
      blob = await finalizeStudioWebm(blob, total * 1000);
    }
    onProgress(100);
    return new File(
      [blob],
      `ileotaku-edit-${Date.now()}.${mimeType.startsWith("video/mp4") ? "mp4" : "webm"}`,
      { type: blob.type },
    );
  } finally {
    cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", visibility);
    if (recorder.state !== "inactive") recorder.stop();
    video.pause();
    video.removeAttribute("src");
    video.load();
    stream.getTracks().forEach((track) => track.stop());
    for (const item of prepared) {
      item.video.pause();
      item.video.removeAttribute("src");
      item.video.load();
      item.source.disconnect();
      item.gain.disconnect();
    }
    await audio.close().catch(() => {});
  }
}

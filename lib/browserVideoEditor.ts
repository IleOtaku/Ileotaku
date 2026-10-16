import { editorDimensions, MAX_EDITOR_BYTES, needsVideoRender, projectDuration, validateClipProject, VIDEO_LOOKS, type ClipProject, type EditorClip } from "./videoEditor";

function aborted(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("Export cancelled.");
}
function waitForMedia(video: HTMLVideoElement, event: string, signal: AbortSignal): Promise<void> {
  aborted(signal);
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => fail(new Error("This clip took too long to load. Try exporting it as an H.264 MP4 from your editor.")), 15000);
    const cleanup = () => { clearTimeout(timer); video.removeEventListener(event, ok); video.removeEventListener("error", error); signal.removeEventListener("abort", cancel); };
    const ok = () => { cleanup(); resolve(); };
    const fail = (reason: Error) => { cleanup(); reject(reason); };
    const error = () => fail(new Error("This browser cannot decode this clip. Export an H.264 MP4 from your editing app."));
    const cancel = () => fail(signal.reason instanceof Error ? signal.reason : new Error("Export cancelled."));
    video.addEventListener(event, ok, { once: true }); video.addEventListener("error", error, { once: true }); signal.addEventListener("abort", cancel, { once: true });
  });
}
async function seek(video: HTMLVideoElement, time: number, signal: AbortSignal) {
  if (Math.abs(video.currentTime - time) > 0.01) { const ready = waitForMedia(video, "seeked", signal); video.currentTime = time; await ready; }
  if (video.readyState < 2) await waitForMedia(video, "loadeddata", signal);
}
export async function readEditorClip(file: File, signal: AbortSignal): Promise<EditorClip> {
  if (file.size > MAX_EDITOR_BYTES) throw new Error("Each source clip must be under 100 MB.");
  if (!/\.(mp4|webm|mov|m4v)$/i.test(file.name) && !["video/mp4", "video/webm", "video/quicktime"].includes(file.type))
    throw new Error("Import an exported MP4, MOV, or WebM video. Editing project files cannot be opened here.");
  const url = URL.createObjectURL(file);
  const video = document.createElement("video"); video.preload = "metadata"; video.playsInline = true;
  try {
    const ready = waitForMedia(video, "loadedmetadata", signal); video.src = url; await ready;
    if (!Number.isFinite(video.duration) || video.duration < 0.25 || !video.videoWidth || !video.videoHeight)
      throw new Error("This file has no usable video timeline. Export a standard MP4 from your editor.");
    return { id: crypto.randomUUID(), file, url, duration: video.duration, width: video.videoWidth, height: video.videoHeight,
      start: 0, end: Math.min(video.duration, 180), speed: 1, muted: false };
  } catch (error) { URL.revokeObjectURL(url); throw error; }
  finally { video.removeAttribute("src"); video.load(); }
}

export function drawEditorFrame(context: CanvasRenderingContext2D, video: HTMLVideoElement, project: ClipProject) {
  const { width, height } = context.canvas;
  context.fillStyle = "#08090b"; context.fillRect(0, 0, width, height);
  const scale = project.fit === "cover" ? Math.max(width / video.videoWidth, height / video.videoHeight) : Math.min(width / video.videoWidth, height / video.videoHeight);
  const w = video.videoWidth * scale, h = video.videoHeight * scale;
  context.save(); context.filter = VIDEO_LOOKS[project.look]; context.drawImage(video, (width - w) / 2, (height - h) / 2, w, h); context.restore();
  const text = project.text.trim();
  if (!text) return;
  const fontSize = Math.max(12, width * 0.055); context.font = `700 ${fontSize}px Arial, sans-serif`;
  const lines: string[] = []; let line = "";
  // Split long unbroken words too, keeping the on-video title inside safe margins.
  for (const char of text) {
    if (char === "\n" || context.measureText(line + char).width > width * 0.82) { lines.push(line); line = char === "\n" ? "" : char; }
    else line += char;
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, 4); const lineHeight = fontSize * 1.2;
  const y = project.textPosition === "top" ? height * 0.14 : project.textPosition === "center" ? (height - lineHeight * shown.length) / 2 : height * 0.78 - lineHeight * (shown.length - 1);
  context.textAlign = "center"; context.textBaseline = "top"; context.fillStyle = "#fff"; context.strokeStyle = "rgba(0,0,0,.8)"; context.lineWidth = Math.max(2, fontSize * 0.13);
  shown.forEach((value, i) => { context.strokeText(value, width / 2, y + i * lineHeight); context.fillText(value, width / 2, y + i * lineHeight); });
}

function playSegment(video: HTMLVideoElement, clip: EditorClip, draw: () => void, signal: AbortSignal, progress: (time: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let frame = 0;
    const timeout = window.setTimeout(() => finish(new Error("Video export stalled. Keep this tab open and try a shorter edit.")), ((clip.end - clip.start) / clip.speed + 25) * 1000);
    function finish(error?: Error) { cancelAnimationFrame(frame); clearTimeout(timeout); video.pause(); video.removeEventListener("ended", end); video.removeEventListener("error", fail); signal.removeEventListener("abort", cancel); if (error) reject(error); else resolve(); }
    const end = () => { draw(); finish(); };
    const fail = () => finish(new Error("A clip could not be played during export."));
    const cancel = () => finish(signal.reason instanceof Error ? signal.reason : new Error("Export cancelled."));
    const tick = () => {
      if (signal.aborted) { cancel(); return; }
      draw(); progress(Math.max(0, Math.min(clip.end, video.currentTime) - clip.start) / clip.speed);
      if (video.currentTime >= clip.end - 0.025 || video.ended) finish(); else frame = requestAnimationFrame(tick);
    };
    video.addEventListener("ended", end, { once: true }); video.addEventListener("error", fail, { once: true }); signal.addEventListener("abort", cancel, { once: true });
    video.playbackRate = clip.speed;
    video.play().then(() => { if (signal.aborted) cancel(); else frame = requestAnimationFrame(tick); }).catch(error => finish(error));
  });
}

/** Export actual pixels and audio, rather than storing trim metadata that downloads could bypass. */
export async function exportClipProject(project: ClipProject, onProgress: (n: number) => void, externalSignal: AbortSignal): Promise<{ file: File; cover: Blob; duration: number; rendered: boolean }> {
  validateClipProject(project);
  const render = needsVideoRender(project);
  if (render && (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement.prototype.captureStream !== "function" || typeof AudioContext === "undefined"))
    throw new Error("Editing exports aren't supported in this browser. You can still upload an unedited export from your editing app.");
  const controller = new AbortController(); const { signal } = controller;
  const cancel = () => controller.abort(externalSignal.reason ?? new Error("Export cancelled."));
  const visibility = () => { if (document.hidden) controller.abort(new Error("Export stopped because the tab was hidden. Keep it open while exporting.")); };
  externalSignal.addEventListener("abort", cancel, { once: true }); document.addEventListener("visibilitychange", visibility);
  if (externalSignal.aborted) cancel();
  const videos: HTMLVideoElement[] = [];
  let audio: AudioContext | null = null, stream: MediaStream | null = null, recorder: MediaRecorder | null = null;
  try {
    aborted(signal);
    // Resume inside the originating user gesture, before loading/seeking media.
    if (render) { audio = new AudioContext(); await audio.resume(); }
    for (const clip of project.clips) {
      const video = document.createElement("video"); video.preload = "auto"; video.playsInline = true;
      videos.push(video); const ready = waitForMedia(video, "loadedmetadata", signal); video.src = clip.url; await ready;
    }
    const canvas = document.createElement("canvas"); Object.assign(canvas, editorDimensions(project));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Video canvas isn't available.");
    const coverIndex = Math.max(0, project.clips.findIndex(c => c.id === project.coverClipId));
    const coverClip = project.clips[coverIndex];
    await seek(videos[coverIndex], Math.max(coverClip.start, Math.min(coverClip.end - 0.05, project.coverTime)), signal);
    drawEditorFrame(context, videos[coverIndex], project);
    const cover = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Couldn't create the cover.")), "image/jpeg", 0.9));
    if (!render) return { file: project.clips[0].file, cover, duration: projectDuration(project), rendered: false };
    const mimeType = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/mp4", "video/webm"].find(t => MediaRecorder.isTypeSupported(t));
    if (!mimeType) throw new Error("No video export format is supported here. Upload a finished video from your editor instead.");
    const destination = audio!.createMediaStreamDestination();
    const gains = videos.map((video, i) => {
      const gain = audio!.createGain(); gain.gain.value = project.clips[i].muted ? 0 : project.volume;
      audio!.createMediaElementSource(video).connect(gain).connect(destination); return gain;
    });
    stream = canvas.captureStream(30); destination.stream.getAudioTracks().forEach(track => stream!.addTrack(track));
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 192_000 });
    const chunks: Blob[] = []; let bytes = 0;
    const recorded = new Promise<Blob>((resolve, reject) => {
      recorder!.ondataavailable = event => { if (event.data.size) { chunks.push(event.data); bytes += event.data.size; if (bytes > MAX_EDITOR_BYTES) controller.abort(new Error("The exported edit exceeds 100 MB. Trim it shorter.")); } };
      recorder!.onerror = () => { const error = new Error("Your browser couldn't encode this edit."); controller.abort(error); reject(error); };
      recorder!.onstop = () => resolve(new Blob(chunks, { type: mimeType.split(";")[0] }));
    });
    void recorded.catch(() => {});
    const total = projectDuration(project); let elapsed = 0;
    for (let i = 0; i < videos.length; i++) {
      aborted(signal);
      if (i > 0) recorder.pause();
      await seek(videos[i], project.clips[i].start, signal);
      drawEditorFrame(context, videos[i], project);
      if (i === 0) recorder.start(250); else recorder.resume();
      // Only the active source contributes audio; paused elements produce silence.
      gains[i].gain.value = project.clips[i].muted ? 0 : project.volume;
      await playSegment(videos[i], project.clips[i], () => drawEditorFrame(context, videos[i], project), signal, time => onProgress(Math.min(99, Math.round((elapsed + time) / total * 100))));
      elapsed += (project.clips[i].end - project.clips[i].start) / project.clips[i].speed;
    }
    recorder.stop(); let blob = await recorded; aborted(signal);
    if (mimeType.startsWith("video/webm")) {
      const { fixWebmDuration } = await import("@fix-webm-duration/fix");
      blob = await fixWebmDuration(blob, total * 1000, { logger: false });
      aborted(signal);
    }
    if (!blob.size || blob.size > MAX_EDITOR_BYTES) throw new Error("The exported video is empty or exceeds 100 MB.");
    onProgress(100);
    return { file: new File([blob], `ileotaku-edit.${mimeType.startsWith("video/mp4") ? "mp4" : "webm"}`, { type: blob.type }), cover, duration: total, rendered: true };
  } finally {
    externalSignal.removeEventListener("abort", cancel); document.removeEventListener("visibilitychange", visibility);
    if (recorder && recorder.state !== "inactive") recorder.stop();
    videos.forEach(video => { video.pause(); video.removeAttribute("src"); video.load(); });
    stream?.getTracks().forEach(track => track.stop());
    if (audio && audio.state !== "closed") await audio.close().catch(() => {});
  }
}

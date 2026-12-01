/**
 * Standalone voice recorder — records to memory only. Nothing touches the network until the caller
 * has the finished Blob and chooses to upload it (the DM composer shows a preview first, then sends).
 *
 * Deliberately knows nothing about React, pointers or buttons: it starts, it stops, it hands back a
 * Blob. Every earlier version of the voice-note feature coupled "stop recording" to detecting a
 * pointer release, which behaves differently on every phone (touchend on an unmounted element,
 * pointercancel from a browser gesture...). Here the only way a recording ends is `stop()`,
 * `cancel()`, or reaching `maxSeconds` — never an input-device event.
 */

import { acquirePreferredMicrophone } from "./audioInput";
import { createVoicePipeline, shouldUseEngine, type VoicePipeline } from "./voiceEngine";

/** Opus at 64 kbps mono is transparent for speech, and a 10-minute note stays under 5 MB, which
 * matters on mobile data. */
const VOICE_BITRATE = 64000;

/** Length limits: 1 min 30 s for everyone, 10 minutes for Platinum. */
export const VOICE_MAX_SECONDS_FREE = 90;
export const VOICE_MAX_SECONDS_PLATINUM = 600;

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4",
];

/** "m:ss" — 0:07, 0:42, 1:30. */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export interface VoiceRecording {
  blob: Blob;
  durationSeconds: number;
}

export class VoiceRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private stream: MediaStream | null = null;
  private startTime = 0;
  private timerInterval: ReturnType<typeof setInterval> | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private levelBuffer: Uint8Array | null = null;
  private maxReached = false;
  private cancelled = false;
  private pipeline: VoicePipeline | null = null;
  /** Records the untouched microphone alongside the processed one, so a stalled engine can never
   * turn a voice note into silence: if the engine's watchdog fires, `stop()` returns this. */
  private backupRecorder: MediaRecorder | null = null;
  private backupChunks: BlobPart[] = [];
  private engineFailed = false;
  /** When the current pause began (0 = not paused). Paused time doesn't count towards the length. */
  private pausedAt = 0;

  get isPaused(): boolean {
    return this.mediaRecorder?.state === "paused";
  }

  /** Pauses recording (both the processed and the backup copy). */
  pause(): void {
    if (this.mediaRecorder?.state !== "recording") return;
    try {
      this.mediaRecorder.pause();
      if (this.backupRecorder?.state === "recording") this.backupRecorder.pause();
      this.pausedAt = Date.now();
    } catch {
      // Browsers without pause support keep recording.
    }
  }

  resume(): void {
    if (this.mediaRecorder?.state !== "paused") return;
    this.startTime += Date.now() - this.pausedAt;
    this.pausedAt = 0;
    this.mediaRecorder.resume();
    if (this.backupRecorder?.state === "paused") this.backupRecorder.resume();
  }

  private now(): number {
    return this.pausedAt || Date.now();
  }

  /** Whether the engine's noise cancellation is cleaning this recording. */
  get noiseCancelled(): boolean {
    return !!this.pipeline?.denoising && !this.engineFailed;
  }

  get isRecording(): boolean {
    return this.mediaRecorder?.state === "recording";
  }

  /** Whole seconds recorded so far (wall clock, so a throttled background tab can't undercount). */
  get elapsedSeconds(): number {
    return this.startTime ? Math.floor((this.now() - this.startTime) / 1000) : 0;
  }

  /** Requests the microphone and starts recording. Rejects if permission is denied or the browser
   * can't record — the caller decides what to tell the user. `onDurationUpdate` is purely for the UI;
   * it can never stop the recording. */
  async start(
    onDurationUpdate: (seconds: number) => void,
    onMaxReached: () => void,
    maxSeconds: number = VOICE_MAX_SECONDS_FREE
  ): Promise<void> {
    if (this.mediaRecorder) throw new Error("Already recording.");
    if (typeof MediaRecorder === "undefined") throw new Error("Voice recording isn't supported in this browser.");

    this.cancelled = false;
    this.engineFailed = false;
    const useEngine = await shouldUseEngine(1200);
    const acquired = await acquirePreferredMicrophone("voice", useEngine ? { noiseSuppression: false } : {});
    if (this.cancelled) {
      acquired.getTracks().forEach(t => t.stop());
      return;
    }
    this.stream = acquired;
    const pipeline = await createVoicePipeline(acquired, "voice", { denoise: useEngine });
    if (this.cancelled) {
      pipeline.close();
      return;
    }
    this.pipeline = pipeline.processed ? pipeline : null;
    pipeline.onFailure(() => {
      this.engineFailed = true;
    });

    const mimeType = MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t)) || "";
    const makeRecorder = (stream: MediaStream): MediaRecorder => {
      try {
        return new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: VOICE_BITRATE });
      } catch {
        // Safari and older recorders sometimes reject explicit bitrate/codec constraints. Fall back
        // to the browser's supported encoder instead of disabling all voice notes.
        return new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      }
    };

    this.chunks = [];
    this.backupChunks = [];
    this.maxReached = false;
    this.pausedAt = 0;
    try {
      this.mediaRecorder = makeRecorder(this.pipeline ? this.pipeline.stream : this.stream);
      if (this.pipeline) {
        try {
          this.backupRecorder = makeRecorder(this.stream);
          this.backupRecorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) this.backupChunks.push(e.data);
          };
        } catch {
          this.backupRecorder = null;
        }
      }
    } catch (error) {
      this.cleanup();
      throw error;
    }

    // Avoid emitting a chunk every 100ms. Background timer/contention on
    // budget phones can delay those events while recording; MediaRecorder will
    // deliver the whole encoded clip on stop (under ~12 MB for the 10-min cap).
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    // Begin encoding immediately after the recorder is constructed. Analysing a
    // waveform is optional work, not something that should delay first audio.
    try {
      this.mediaRecorder.start();
      this.startTime = Date.now();
    } catch (error) {
      this.cleanup();
      throw error;
    }
    try {
      this.backupRecorder?.start();
    } catch {
      this.backupRecorder = null;
    }

    // Live input level for the waveform animation. Best-effort — recording never depends on it.
    // The engine already meters its output; otherwise tap the raw microphone.
    if (!this.pipeline) try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        this.audioContext = new Ctor();
        const source = this.audioContext.createMediaStreamSource(this.stream);
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 512;
        source.connect(this.analyser);
        this.levelBuffer = new Uint8Array(this.analyser.fftSize);
      }
    } catch {
      this.analyser = null;
    }

    let lastReported = -1;
    this.timerInterval = setInterval(() => {
      const elapsed = Math.floor((this.now() - this.startTime) / 1000);
      if (elapsed !== lastReported) {
        lastReported = elapsed;
        onDurationUpdate(Math.min(elapsed, maxSeconds));
      }
      if (elapsed >= maxSeconds && !this.maxReached) {
        this.maxReached = true;
        if (this.timerInterval) clearInterval(this.timerInterval);
        this.timerInterval = null;
        onMaxReached();
      }
    }, 200);
  }

  /** Current input loudness, 0..1 (RMS) — 0 if the analyser isn't available. */
  getLevel(): number {
    if (this.pipeline) return this.pipeline.level();
    if (!this.analyser || !this.levelBuffer) return 0;
    this.analyser.getByteTimeDomainData(this.levelBuffer as Uint8Array<ArrayBuffer>);
    let sum = 0;
    for (let i = 0; i < this.levelBuffer.length; i++) {
      const v = (this.levelBuffer[i] - 128) / 128;
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / this.levelBuffer.length) * 3);
  }

  /** Stops and returns everything recorded, or null if nothing usable was captured. */
  async stop(): Promise<VoiceRecording | null> {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    const recorder = this.mediaRecorder;
    if (!recorder || recorder.state === "inactive") {
      this.cleanup();
      return null;
    }
    const durationSeconds = Math.round((this.now() - this.startTime) / 1000);
    this.pausedAt = 0;

    const finish = (rec: MediaRecorder | null, chunks: () => BlobPart[]): Promise<Blob | null> =>
      new Promise((resolve) => {
        if (!rec || rec.state === "inactive") return resolve(null);
        rec.onstop = () => resolve(new Blob(chunks(), { type: rec.mimeType || "audio/webm" }));
        try {
          rec.stop(); // flushes the final chunk, then fires onstop
        } catch {
          resolve(null);
        }
      });
    const [main, backup] = await Promise.all([
      finish(recorder, () => this.chunks),
      finish(this.backupRecorder, () => this.backupChunks),
    ]);
    const blob = this.engineFailed && backup && backup.size > 0 ? backup : main && main.size > 0 ? main : backup;
    this.cleanup();
    return blob && blob.size > 0 ? { blob, durationSeconds } : null;
  }

  /** Throws the recording away. Safe to call in any state. */
  cancel(): void {
    this.cancelled = true;
    if (this.timerInterval) clearInterval(this.timerInterval);
    this.timerInterval = null;
    for (const recorder of [this.mediaRecorder, this.backupRecorder]) {
      if (!recorder) continue;
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // already stopping
        }
      }
    }
    this.cleanup();
  }

  private cleanup(): void {
    this.pipeline?.close();
    this.pipeline = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.mediaRecorder = null;
    this.backupRecorder = null;
    this.chunks = [];
    this.backupChunks = [];
    this.startTime = 0;
    this.analyser = null;
    this.levelBuffer = null;
    this.audioContext?.close().catch(() => {});
    this.audioContext = null;
  }
}

/** Waveform for the preview and the sent message: `bars` values in 12..100, the loudness of each
 * equal slice of the recording. Uses the browser's own audio decoder; if it can't decode this format
 * (some Safari/webm combinations) it falls back to a stable, natural-looking pattern seeded from the
 * blob's size, so the UI always has something to draw. */
export async function computeWaveform(blob: Blob, bars = 40): Promise<number[]> {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error("no AudioContext");
    const ctx = new Ctor();
    try {
      const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
      const data = audio.getChannelData(0);
      const size = Math.floor(data.length / bars) || 1;
      const raw: number[] = [];
      for (let i = 0; i < bars; i++) {
        let sum = 0;
        const start = i * size;
        for (let j = 0; j < size && start + j < data.length; j++) sum += Math.abs(data[start + j]);
        raw.push(sum / size);
      }
      const peak = Math.max(...raw, 0.0001);
      return raw.map((v) => Math.round(12 + (v / peak) * 88));
    } finally {
      ctx.close().catch(() => {});
    }
  } catch {
    return seededWaveform(blob.size, bars);
  }
}

/** Deterministic pseudo-random waveform (so the same message always draws the same bars). */
export function seededWaveform(seed: number, bars = 40): number[] {
  let s = (Math.abs(Math.floor(seed)) % 2147483647) || 1;
  return Array.from({ length: bars }, () => {
    s = (s * 48271) % 2147483647;
    return 20 + Math.round((s / 2147483647) * 75);
  });
}

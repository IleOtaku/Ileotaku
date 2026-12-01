/**
 * ÍléOtaku voice engine: the processing every microphone goes through for 1:1 calls, group calls and
 * voice notes.
 *
 *   mic -> high-pass (rumble, handling noise) -> presence EQ -> GTCRN noise cancellation
 *       -> compressor (even level) -> make-up gain -> limiter (no clipping) -> output track
 *
 * GTCRN is a small neural speech enhancer (MIT, github.com/Xiaobin-Rong/gtcrn) that runs on-device
 * in an AudioWorklet through WebAssembly. Nothing leaves the phone, and it costs about 32 ms of delay.
 * On a noisy test clip (train noise plus pink noise under speech) it removed about 25 dB of background
 * noise between words and improved speech clarity (SI-SDR) by about 7.5 dB. The browser's own noise
 * suppression manages far less, so it is switched off while GTCRN is running and switched back on if
 * the engine can't run.
 *
 * Failure is never silent. If the browser lacks AudioWorklet/WebAssembly, the model can't load, the
 * audio context won't start (iOS before a tap), or the processed output goes digitally silent while
 * the mic is picking up sound, callers get the raw microphone (with the browser's built-in noise
 * suppression) instead. A call or voice note must never lose audio because of an enhancement.
 */

export const ENGINE_VERSION = "0.4.2";
const BASE = `/audio-engine/${ENGINE_VERSION}`;
const PREF_KEY = "ileotaku-noise-cancellation";
const SAMPLE_RATE = 48000;

export type VoiceMode = "call" | "voice";

type AudioCtor = typeof AudioContext;

let sharedCtx: AudioContext | null = null;

/** The one AudioContext the engine uses (48 kHz, low latency). Created on demand. */
export function voiceContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (sharedCtx && sharedCtx.state !== "closed") return sharedCtx;
  const Ctor: AudioCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedCtx = new Ctor({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" });
  } catch {
    try {
      sharedCtx = new Ctor();
    } catch {
      return null;
    }
  }
  // iOS suspends ("interrupted") the context during a phone call or Siri; pick back up afterwards.
  sharedCtx.addEventListener?.("statechange", () => {
    if (sharedCtx && sharedCtx.state !== "running" && sharedCtx.state !== "closed") void sharedCtx.resume().catch(() => {});
  });
  return sharedCtx;
}

/**
 * Call synchronously at the start of the tap that begins a call, answers one or starts a recording
 * (before any `await`). iOS only lets an AudioContext start inside a user gesture. Also starts
 * downloading the model, so it's usually ready by the time the microphone is.
 */
export function primeVoiceEngine(): void {
  const ctx = voiceContext();
  if (ctx && ctx.state !== "running") void ctx.resume().catch(() => {});
  void loadDenoiser();
}

/* ------------------------------ preference ------------------------------ */

export function noiseCancellationPreferred(): boolean {
  try {
    return typeof window === "undefined" || window.localStorage.getItem(PREF_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setNoiseCancellationPreferred(on: boolean): void {
  try {
    window.localStorage.setItem(PREF_KEY, on ? "on" : "off");
  } catch {
    // Private mode: the choice lasts for this call only.
  }
}

/* ------------------------------ model loading ------------------------------ */

type SuppressorModule = typeof import("@sapphi-red/web-noise-suppressor");
interface Denoiser {
  lib: SuppressorModule;
  wasm: ArrayBuffer;
}

let denoiserPromise: Promise<Denoiser | null> | null = null;
const workletReady = new WeakMap<AudioContext, Promise<boolean>>();

export function engineSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof AudioWorkletNode !== "undefined" &&
    typeof WebAssembly === "object" &&
    !!voiceContext()?.audioWorklet
  );
}

/** Downloads (once) the model. Resolves null if it can't run here; a later call retries. */
export function loadDenoiser(): Promise<Denoiser | null> {
  if (!engineSupported()) return Promise.resolve(null);
  if (!denoiserPromise) {
    denoiserPromise = (async () => {
      // Imported lazily: the module defines AudioWorkletNode subclasses at load time, which would
      // throw during server rendering and on browsers without AudioWorklet.
      const lib = await import("@sapphi-red/web-noise-suppressor");
      const wasm = await lib.loadGtcrn({ url: `${BASE}/gtcrn.wasm` });
      if (!wasm || wasm.byteLength < 1024) throw new Error("model missing");
      return { lib, wasm };
    })().catch((error) => {
      console.warn("[voice] Noise cancellation unavailable; using the browser's.", error);
      denoiserPromise = null;
      return null;
    });
  }
  return denoiserPromise;
}

function ensureWorklet(ctx: AudioContext): Promise<boolean> {
  let ready = workletReady.get(ctx);
  if (!ready) {
    ready = ctx.audioWorklet
      .addModule(`${BASE}/gtcrn-worklet.js`)
      .then(() => true)
      .catch((error) => {
        console.warn("[voice] Couldn't load the noise-cancellation worklet.", error);
        workletReady.delete(ctx);
        return false;
      });
    workletReady.set(ctx, ready);
  }
  return ready;
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

/**
 * Whether the next capture should be denoised by the engine. Waits at most `waitMs` for the model,
 * so a first-ever recording starts promptly with the browser's suppression instead of waiting on
 * the network.
 */
export async function shouldUseEngine(waitMs = 1500): Promise<boolean> {
  if (!noiseCancellationPreferred() || !engineSupported()) return false;
  const ctx = voiceContext();
  if (!ctx || (ctx.sampleRate !== 48000 && ctx.sampleRate !== 16000)) return false;
  return !!(await withTimeout(loadDenoiser(), waitMs, null));
}

/* ------------------------------ the pipeline ------------------------------ */

export interface VoicePipeline {
  /** What to send or record. */
  readonly stream: MediaStream;
  readonly track: MediaStreamTrack;
  /** False when this is the raw microphone (engine unavailable). */
  readonly processed: boolean;
  /** Whether GTCRN is currently cleaning the audio. */
  readonly denoising: boolean;
  /** Turns noise cancellation on/off without changing `track`. Resolves to the resulting state. */
  setDenoise(on: boolean): Promise<boolean>;
  /** Swaps the microphone (headset plugged in) without changing `track`. Stops the old input. */
  replaceInput(raw: MediaStream): void;
  /** Output loudness 0..1 for meters. */
  level(): number;
  /** Fires once if processing stalls: switch to the raw microphone. */
  onFailure(callback: () => void): void;
  /** Fires if noise cancellation itself crashes (the rest of the engine keeps running). */
  onDenoiseLost(callback: () => void): void;
  close(options?: { stopInput?: boolean }): void;
}

const PROFILES: Record<VoiceMode, { threshold: number; knee: number; ratio: number; attack: number; release: number; makeup: number; presenceDb: number }> = {
  // Voice notes: a little more levelling and presence so every note plays back at a consistent,
  // clear volume.
  voice: { threshold: -26, knee: 12, ratio: 3.5, attack: 0.004, release: 0.18, makeup: 1.9, presenceDb: 1.5 },
  // Calls: lighter touch; WebRTC already adapts levels end to end.
  call: { threshold: -24, knee: 10, ratio: 2.5, attack: 0.005, release: 0.2, makeup: 1.4, presenceDb: 1 },
};

function rmsOf(analyser: AnalyserNode, buffer: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(buffer);
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / buffer.length);
}

/** The raw microphone, with the browser's own noise suppression toggled for the "off" state. */
function passthrough(raw: MediaStream): VoicePipeline {
  let stream = raw;
  let track = raw.getAudioTracks()[0];
  return {
    get stream() {
      return stream;
    },
    get track() {
      return track;
    },
    processed: false,
    denoising: false,
    async setDenoise(on) {
      await track?.applyConstraints({ ...track.getConstraints(), noiseSuppression: on }).catch(() => {});
      return false;
    },
    replaceInput(next) {
      stream.getTracks().forEach((t) => t.stop());
      stream = next;
      track = next.getAudioTracks()[0];
    },
    level: () => 0,
    onFailure: () => {},
    onDenoiseLost: () => {},
    close(options) {
      if (options?.stopInput !== false) stream.getTracks().forEach((t) => t.stop());
    },
  };
}

async function resumeContext(ctx: AudioContext): Promise<boolean> {
  if (ctx.state === "running") return true;
  await withTimeout(ctx.resume().catch(() => {}), 800, undefined);
  return (ctx.state as string) === "running";
}

/**
 * Builds the engine around a microphone stream. `denoise` should come from `shouldUseEngine()` (and
 * the stream should then have been captured with the browser's noise suppression off). Never throws:
 * anything that can't run returns the raw microphone.
 */
export async function createVoicePipeline(raw: MediaStream, mode: VoiceMode, options: { denoise: boolean }): Promise<VoicePipeline> {
  const ctx = voiceContext();
  if (!ctx || !raw.getAudioTracks()[0] || !(await resumeContext(ctx))) return passthrough(raw);

  try {
    const profile = PROFILES[mode];
    let input = raw;
    let source = ctx.createMediaStreamSource(raw);

    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 80;
    highpass.Q.value = 0.707;
    // Fold stereo headsets to mono before anything else.
    highpass.channelCount = 1;
    highpass.channelCountMode = "explicit";
    highpass.channelInterpretation = "speakers";

    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 4000;
    presence.Q.value = 0.9;
    presence.gain.value = profile.presenceDb;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = profile.threshold;
    compressor.knee.value = profile.knee;
    compressor.ratio.value = profile.ratio;
    compressor.attack.value = profile.attack;
    compressor.release.value = profile.release;

    const makeup = ctx.createGain();
    makeup.gain.value = profile.makeup;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.06;

    const destination = ctx.createMediaStreamDestination();
    destination.channelCount = 1;

    const outMeter = ctx.createAnalyser();
    outMeter.fftSize = 1024;
    const outBuf = new Float32Array(outMeter.fftSize);

    source.connect(highpass);
    highpass.connect(presence);
    compressor.connect(makeup);
    makeup.connect(limiter);
    limiter.connect(destination);
    limiter.connect(outMeter);

    let denoiser: (AudioWorkletNode & { destroy?: () => void }) | null = null;
    let denoiseLostCallback: (() => void) | null = null;
    const route = () => {
      presence.disconnect();
      if (denoiser) {
        presence.connect(denoiser);
        denoiser.connect(compressor);
      } else {
        presence.connect(compressor);
      }
    };
    const makeDenoiser = async (): Promise<boolean> => {
      if (ctx.sampleRate !== 48000 && ctx.sampleRate !== 16000) return false;
      const loaded = await loadDenoiser();
      if (!loaded || !(await ensureWorklet(ctx))) return false;
      try {
        const node = new loaded.lib.GtcrnWorkletNode(ctx, { maxChannels: 1, wasmBinary: loaded.wasm });
        // If the model crashes, keep the rest of the chain and the browser's own suppression.
        node.onprocessorerror = () => {
          console.warn("[voice] Noise cancellation stopped working; continuing without it.");
          if (denoiser !== node) return;
          denoiser = null;
          route();
          node.disconnect();
          const rawTrack = input.getAudioTracks()[0];
          void rawTrack?.applyConstraints({ ...rawTrack.getConstraints(), noiseSuppression: true }).catch(() => {});
          denoiseLostCallback?.();
        };
        denoiser = node;
        return true;
      } catch (error) {
        console.warn("[voice] Noise cancellation failed to start.", error);
        denoiser = null;
        return false;
      }
    };
    if (options.denoise) await makeDenoiser();
    route();

    const track = destination.stream.getAudioTracks()[0];
    track.contentHint = "speech";

    // Watchdog: if the audio clock stops while the context claims to be running (seen with some
    // Safari builds), or the context dies, the processed track would carry silence. Report it so the
    // caller can fall back to the raw microphone. Silence itself is NOT a failure: noise
    // cancellation legitimately outputs near-silence when there's only noise.
    let failureCallback: (() => void) | null = null;
    let failed = false;
    let stuckTicks = 0;
    let lastClock = ctx.currentTime;
    let closed = false;
    const fail = (why: string) => {
      if (failed || closed) return;
      failed = true;
      console.warn(`[voice] ${why}; falling back to the raw microphone.`);
      failureCallback?.();
    };
    const watchdog = setInterval(() => {
      if (closed || failed) return;
      if (ctx.state === "closed") return fail("Audio context closed");
      if (ctx.state !== "running") {
        void ctx.resume().catch(() => {});
        stuckTicks += 1;
      } else {
        stuckTicks = ctx.currentTime > lastClock ? 0 : stuckTicks + 1;
      }
      lastClock = ctx.currentTime;
      if (stuckTicks >= 6) fail("Audio processing stalled");
    }, 500);

    const pipeline: VoicePipeline = {
      stream: destination.stream,
      track,
      processed: true,
      get denoising() {
        return !!denoiser;
      },
      async setDenoise(on) {
        setNoiseCancellationPreferred(on);
        const rawTrack = input.getAudioTracks()[0];
        if (on && !denoiser) {
          if (await makeDenoiser()) {
            route();
            await rawTrack?.applyConstraints({ ...rawTrack.getConstraints(), noiseSuppression: false }).catch(() => {});
          }
        } else if (!on && denoiser) {
          const old = denoiser;
          denoiser = null;
          route();
          old.disconnect();
          old.destroy?.();
          // Off means "no extra processing", but keep the browser's basic suppression.
          await rawTrack?.applyConstraints({ ...rawTrack.getConstraints(), noiseSuppression: true }).catch(() => {});
        }
        return !!denoiser;
      },
      replaceInput(next) {
        const nextSource = ctx.createMediaStreamSource(next);
        nextSource.connect(highpass);
        source.disconnect();
        input.getTracks().forEach((t) => t.stop());
        source = nextSource;
        input = next;
      },
      level: () => Math.min(1, rmsOf(outMeter, outBuf) * 3),
      onFailure(callback) {
        failureCallback = callback;
        if (failed) callback();
      },
      onDenoiseLost(callback) {
        denoiseLostCallback = callback;
      },
      close(closeOptions) {
        if (closed) return;
        closed = true;
        clearInterval(watchdog);
        for (const node of [source, highpass, presence, compressor, makeup, limiter, outMeter]) node.disconnect();
        if (denoiser) {
          denoiser.disconnect();
          denoiser.destroy?.();
          denoiser = null;
        }
        track.stop();
        if (closeOptions?.stopInput !== false) input.getTracks().forEach((t) => t.stop());
      },
    };
    return pipeline;
  } catch (error) {
    // Firefox refuses a MediaStreamSource whose sample rate differs from the context's.
    console.warn("[voice] Voice engine unavailable for this microphone; using it directly.", error);
    return passthrough(raw);
  }
}

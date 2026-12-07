/**
 * Audio fingerprints for "is this the same sound?" — the landmark method Shazam published
 * (Wang, 2003): find the loudest points of a spectrogram, then hash pairs of nearby peaks as
 * (frequency 1, frequency 2, time between them). Those hashes survive re-encoding, volume changes,
 * background noise, and a clip starting anywhere inside the original, because they describe the
 * shape of the music rather than its bytes. Two recordings of the same audio share many hashes at
 * one consistent time offset; unrelated audio shares a few at random offsets.
 *
 * Pure TypeScript with no browser or Node APIs, so the server computes it (the only trusted place:
 * a fingerprint decides who owns a sound) and the tests run it on synthetic audio.
 */

export const FP_SAMPLE_RATE = 11025;
const FRAME = 1024;
const HOP = 512;
/** Seconds per spectrogram frame step (≈46 ms). */
export const FP_FRAME_SECONDS = HOP / FP_SAMPLE_RATE;
const MIN_BIN = 6; // ≈65 Hz: below this is rumble and DC
const MAX_BIN = 470; // ≈5 kHz: above this, lossy encoders smear or drop content
const PEAK_TIME_RADIUS = 4; // frames either side a peak must beat (≈0.19 s)
const PEAK_FREQ_RADIUS = 10; // bins either side (≈110 Hz)
const PEAKS_PER_SECOND = 24;
const FAN_OUT = 6;
const TARGET_MIN_DT = 1;
const TARGET_MAX_DT = 63; // fits 6 bits, ≈2.9 s
const TARGET_MAX_DF = 96;

export interface Fingerprint {
  /** 22-bit landmark hashes. */
  hashes: Uint32Array;
  /** Anchor frame of each hash, parallel to `hashes`. */
  times: Uint16Array;
  /** Seconds of audio fingerprinted. */
  seconds: number;
}

/** In-place radix-2 FFT. `re`/`im` length must be a power of two. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Log-magnitude spectrogram, frames × bins (bins MIN_BIN..MAX_BIN), row-major. */
function spectrogram(samples: Float32Array): { data: Float32Array; frames: number; bins: number } {
  const frames = samples.length < FRAME ? 0 : Math.floor((samples.length - FRAME) / HOP) + 1;
  const bins = MAX_BIN - MIN_BIN;
  const data = new Float32Array(frames * bins);
  const window = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1));
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  for (let f = 0; f < frames; f++) {
    const start = f * HOP;
    for (let i = 0; i < FRAME; i++) {
      re[i] = samples[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    const row = f * bins;
    for (let b = 0; b < bins; b++) {
      const k = b + MIN_BIN;
      data[row + b] = Math.log(1e-10 + re[k] * re[k] + im[k] * im[k]);
    }
  }
  return { data, frames, bins };
}

interface Peak { t: number; f: number; m: number }

/** Points louder than everything within ±PEAK_TIME_RADIUS frames and ±PEAK_FREQ_RADIUS bins
 * (a separable max filter), above the track's own noise floor, thinned to the strongest
 * PEAKS_PER_SECOND in each second so dense and sparse music give similar hash counts. */
function findPeaks(spec: { data: Float32Array; frames: number; bins: number }): Peak[] {
  const { data, frames, bins } = spec;
  if (!frames) return [];
  const alongF = new Float32Array(data.length);
  for (let t = 0; t < frames; t++) {
    const row = t * bins;
    for (let b = 0; b < bins; b++) {
      let m = -Infinity;
      const lo = Math.max(0, b - PEAK_FREQ_RADIUS);
      const hi = Math.min(bins - 1, b + PEAK_FREQ_RADIUS);
      for (let k = lo; k <= hi; k++) if (data[row + k] > m) m = data[row + k];
      alongF[row + b] = m;
    }
  }
  // Noise floor: the median of the spectrogram, so silence and hiss never produce peaks.
  const sample: number[] = [];
  const step = Math.max(1, Math.floor(data.length / 4000));
  for (let i = 0; i < data.length; i += step) sample.push(data[i]);
  sample.sort((a, b) => a - b);
  const floor = sample[Math.floor(sample.length / 2)] + 2.5; // ≈ +11 dB in power
  const peaks: Peak[] = [];
  for (let t = 0; t < frames; t++) {
    const row = t * bins;
    const lo = Math.max(0, t - PEAK_TIME_RADIUS);
    const hi = Math.min(frames - 1, t + PEAK_TIME_RADIUS);
    for (let b = 0; b < bins; b++) {
      const v = data[row + b];
      if (v < floor || v !== alongF[row + b]) continue;
      let isMax = true;
      for (let k = lo; k <= hi && isMax; k++) if (alongF[k * bins + b] > v) isMax = false;
      if (isMax) peaks.push({ t, f: b + MIN_BIN, m: v });
    }
  }
  const windowFrames = Math.round(1 / FP_FRAME_SECONDS);
  const kept: Peak[] = [];
  for (let start = 0; start < frames; start += windowFrames) {
    const inWindow = peaks.filter((p) => p.t >= start && p.t < start + windowFrames);
    inWindow.sort((a, b) => b.m - a.m);
    kept.push(...inWindow.slice(0, PEAKS_PER_SECOND));
  }
  return kept.sort((a, b) => a.t - b.t || a.f - b.f);
}

/** (f1, f2, dt) → one 22-bit number. Frequencies are halved so a one-bin wobble from re-encoding
 * still lands on the same hash most of the time. */
export function landmarkHash(f1: number, f2: number, dt: number): number {
  return (((f1 >> 1) & 0xff) << 14) | (((f2 >> 1) & 0xff) << 6) | (dt & 0x3f);
}

export function fingerprint(samples: Float32Array, sampleRate = FP_SAMPLE_RATE): Fingerprint {
  const mono = sampleRate === FP_SAMPLE_RATE ? samples : resample(samples, sampleRate, FP_SAMPLE_RATE);
  const peaks = findPeaks(spectrogram(normalise(mono)));
  const hashes: number[] = [];
  const times: number[] = [];
  for (let i = 0; i < peaks.length; i++) {
    const a = peaks[i];
    let paired = 0;
    for (let j = i + 1; j < peaks.length && paired < FAN_OUT; j++) {
      const b = peaks[j];
      const dt = b.t - a.t;
      if (dt < TARGET_MIN_DT) continue;
      if (dt > TARGET_MAX_DT) break;
      if (Math.abs(b.f - a.f) > TARGET_MAX_DF) continue;
      hashes.push(landmarkHash(a.f, b.f, dt));
      times.push(Math.min(a.t, 0xffff));
      paired++;
    }
  }
  return { hashes: Uint32Array.from(hashes), times: Uint16Array.from(times), seconds: mono.length / FP_SAMPLE_RATE };
}

/** Scales to a peak of 1 so quiet and loud uploads of the same sound look alike. */
function normalise(samples: Float32Array): Float32Array {
  let max = 0;
  for (let i = 0; i < samples.length; i++) max = Math.max(max, Math.abs(samples[i]));
  if (max === 0 || max === 1) return samples;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] / max;
  return out;
}

/** Linear-interpolation resampler with a box pre-filter when downsampling. Good enough for
 * fingerprinting, which only looks below 5 kHz. */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples;
  let src = samples;
  const ratio = from / to;
  if (ratio > 1.5) {
    const w = Math.floor(ratio);
    src = new Float32Array(samples.length);
    let acc = 0;
    for (let i = 0; i < samples.length; i++) {
      acc += samples[i];
      if (i >= w) acc -= samples[i - w];
      src[i] = acc / Math.min(i + 1, w);
    }
  }
  const length = Math.floor(src.length / ratio);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const x = i * ratio;
    const i0 = Math.floor(x);
    const i1 = Math.min(src.length - 1, i0 + 1);
    out[i] = src[i0] + (src[i1] - src[i0]) * (x - i0);
  }
  return out;
}

/* ------------------------------- Matching ------------------------------- */

export interface MatchScore {
  /** Hashes that line up at the single best time offset. */
  aligned: number;
  /** Seconds into the reference where the query starts. */
  offsetSeconds: number;
  /** aligned ÷ query hashes: how much of the query the reference explains. */
  coverage: number;
}

/** Counts the query's hashes found in the reference at one consistent offset (the histogram of
 * reference time − query time peaks for a true match and stays flat for unrelated audio). */
export function scoreMatch(query: Pick<Fingerprint, "hashes" | "times">, ref: Pick<Fingerprint, "hashes" | "times">): MatchScore {
  const index = new Map<number, number[]>();
  for (let i = 0; i < ref.hashes.length; i++) {
    const list = index.get(ref.hashes[i]);
    if (list) list.push(ref.times[i]);
    else index.set(ref.hashes[i], [ref.times[i]]);
  }
  const histogram = new Map<number, number>();
  let best = 0;
  let bestOffset = 0;
  for (let i = 0; i < query.hashes.length; i++) {
    const list = index.get(query.hashes[i]);
    if (!list || list.length > 40) continue; // a hash everywhere tells us nothing
    const counted = new Set<number>();
    for (const t of list) {
      const offset = t - query.times[i];
      if (counted.has(offset)) continue;
      counted.add(offset);
      const n = (histogram.get(offset) ?? 0) + 1;
      histogram.set(offset, n);
      if (n > best) { best = n; bestOffset = offset; }
    }
  }
  // Neighbouring offsets are the same alignment split by frame rounding.
  const aligned = best + Math.max(histogram.get(bestOffset - 1) ?? 0, histogram.get(bestOffset + 1) ?? 0);
  return {
    aligned,
    offsetSeconds: bestOffset * FP_FRAME_SECONDS,
    coverage: query.hashes.length ? aligned / query.hashes.length : 0,
  };
}

/** The bar a match has to clear. Unrelated music lines up a handful of hashes by chance; the same
 * audio lines up dozens even after re-encoding, voice-over and noise. */
export const MATCH_MIN_ALIGNED = 40;
export const MATCH_MIN_COVERAGE = 0.05;
export function isSameSound(score: MatchScore): boolean {
  return score.aligned >= MATCH_MIN_ALIGNED && score.coverage >= MATCH_MIN_COVERAGE;
}

/** Too little structure to fingerprint (silence, a single tone, a two-second clip). */
export function tooQuietToMatch(fp: Fingerprint): boolean {
  return fp.hashes.length < 60;
}

/* ------------------------- Sampled lookup index ------------------------- */

/** Mixes a hash so sampling and bucketing don't follow its frequency/time bit layout. */
function mix(h: number): number {
  let x = h ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}
export const INDEX_SAMPLE_MOD = 128;
export const INDEX_BUCKETS = 1024;
/** Only ~1 in 128 hashes goes into the shared lookup index: plenty to shortlist the right sound
 * (a 30 s clip still carries a dozen), cheap enough to write and read on Firestore's free tier.
 * The full fingerprint then confirms or rejects each shortlisted sound. */
export function indexKeys(hashes: Uint32Array): Array<{ bucket: string; key: string }> {
  const seen = new Set<number>();
  const out: Array<{ bucket: string; key: string }> = [];
  for (const h of hashes) {
    const m = mix(h);
    if (m % INDEX_SAMPLE_MOD !== 0 || seen.has(h)) continue;
    seen.add(h);
    out.push({ bucket: String((m >>> 7) % INDEX_BUCKETS), key: "h" + h.toString(36) });
  }
  return out;
}

/* ------------------------------ Storage ------------------------------ */

/** hashes (u32 LE) then times (u16 LE), for one Firestore Bytes field. */
export function packFingerprint(fp: Pick<Fingerprint, "hashes" | "times">): Uint8Array {
  const n = fp.hashes.length;
  const out = new Uint8Array(n * 6);
  const view = new DataView(out.buffer);
  for (let i = 0; i < n; i++) view.setUint32(i * 4, fp.hashes[i], true);
  for (let i = 0; i < n; i++) view.setUint16(n * 4 + i * 2, fp.times[i], true);
  return out;
}
export function unpackFingerprint(bytes: Uint8Array): Pick<Fingerprint, "hashes" | "times"> {
  const n = Math.floor(bytes.length / 6);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hashes = new Uint32Array(n);
  const times = new Uint16Array(n);
  for (let i = 0; i < n; i++) hashes[i] = view.getUint32(i * 4, true);
  for (let i = 0; i < n; i++) times[i] = view.getUint16(n * 4 + i * 2, true);
  return { hashes, times };
}

/* ------------------------------ WAV decode ------------------------------ */

/** Mono float samples from a RIFF/WAVE file: 8/16/24/32-bit PCM or 32-bit float, any channels. */
export function decodeWav(bytes: Uint8Array): { samples: Float32Array; sampleRate: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a WAV file.");
  let offset = 12;
  let format = 0, channels = 0, sampleRate = 0, bits = 0;
  let dataStart = -1, dataLength = 0;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    let size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 26) format = view.getUint16(body + 24, true);
    } else if (id === "data") {
      // Streamed WAVs sometimes leave the size at 0 or 0xFFFFFFFF: read to the end.
      if (size === 0 || size === 0xffffffff || body + size > bytes.length) size = bytes.length - body;
      dataStart = body;
      dataLength = size;
      break;
    }
    offset = body + size + (size & 1);
  }
  if (dataStart < 0 || !channels || !sampleRate) throw new Error("WAV has no audio.");
  const bytesPer = bits / 8;
  if (!((format === 1 && [1, 2, 3, 4].includes(bytesPer)) || (format === 3 && bytesPer === 4)))
    throw new Error("Unsupported WAV encoding.");
  const frames = Math.floor(dataLength / (bytesPer * channels));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const o = dataStart + (i * channels + c) * bytesPer;
      let v: number;
      if (format === 3) v = view.getFloat32(o, true);
      else if (bytesPer === 1) v = (bytes[o] - 128) / 128;
      else if (bytesPer === 2) v = view.getInt16(o, true) / 32768;
      else if (bytesPer === 3) v = ((bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16)) << 8 >> 8) / 8388608;
      else v = view.getInt32(o, true) / 2147483648;
      sum += v;
    }
    samples[i] = sum / channels;
  }
  return { samples, sampleRate };
}

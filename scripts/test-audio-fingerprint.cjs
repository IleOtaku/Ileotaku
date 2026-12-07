"use strict";
// Sound matching on synthetic music: the same sound must be recognised after it is trimmed,
// re-encoded, turned down, talked over and mixed with noise; different music must not match.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

function load(path) {
  const js = ts.transpileModule(fs.readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, require);
  return mod.exports;
}
const fp = load("lib/audioFingerprint.ts");
const SR = fp.FP_SAMPLE_RATE;

// Deterministic PRNG so the test never flakes.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** A "song": a melody of random notes with harmonics, a bass line and percussive clicks. */
function song(seed, seconds, sr = SR) {
  const r = rng(seed);
  const out = new Float32Array(Math.floor(seconds * sr));
  let t = 0;
  while (t < out.length) {
    const len = Math.floor(sr * (0.15 + r() * 0.35));
    const midi = 48 + Math.floor(r() * 36);
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    const bass = f / 4;
    const amp = 0.3 + r() * 0.5;
    for (let i = 0; i < len && t + i < out.length; i++) {
      const x = (t + i) / sr;
      const env = Math.min(1, i / 200) * Math.exp(-i / (len * 0.9));
      out[t + i] += amp * env * (Math.sin(2 * Math.PI * f * x) + 0.5 * Math.sin(4 * Math.PI * f * x) + 0.25 * Math.sin(6 * Math.PI * f * x));
      out[t + i] += 0.3 * Math.sin(2 * Math.PI * bass * x);
      if (i < 60) out[t + i] += (r() - 0.5) * 0.8 * (1 - i / 60);
    }
    t += len;
  }
  return out;
}
function noise(seed, n, level) {
  const r = rng(seed);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (r() - 0.5) * 2 * level;
  return out;
}
function mix(a, b, gainB = 1) {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] + (i < b.length ? b[i] * gainB : 0);
  return out;
}
function slice(a, fromSec, toSec, sr = SR) { return a.slice(Math.floor(fromSec * sr), Math.floor(toSec * sr)); }
function gain(a, g) { return a.map((v) => v * g); }
/** Crude lossy-codec stand-in: 8-bit quantisation plus a one-pole low-pass. */
function degrade(a) {
  const out = new Float32Array(a.length);
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    y = y * 0.35 + a[i] * 0.65;
    out[i] = Math.round(y * 127) / 127;
  }
  return out;
}
/** Speech-like voice-over: bursts of formant-ish tones at syllable rate. */
function voice(seed, n) {
  const r = rng(seed);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const syll = Math.floor(i / (SR * 0.22));
    const on = (syll * 7919 + seed) % 3 !== 0;
    if (!on) continue;
    const f0 = 140 + ((syll * 31) % 60);
    const x = i / SR;
    out[i] = 0.4 * (Math.sin(2 * Math.PI * f0 * x) + 0.6 * Math.sin(2 * Math.PI * 700 * x) * Math.sin(2 * Math.PI * 3 * x) + (r() - 0.5) * 0.2);
  }
  return out;
}

const original = song(1, 60);
const ref = fp.fingerprint(original);
assert.ok(ref.hashes.length > 2000 && ref.hashes.length === ref.times.length, `reference hashes: ${ref.hashes.length}`);
// About 24 peaks a second, each paired with up to 6 targets.
assert.ok(ref.hashes.length / 60 < 24 * 6 + 1, "hash density is bounded");

const cases = {
  "same audio": fp.fingerprint(original),
  "20 s clip from 17.3 s in": fp.fingerprint(slice(original, 17.3, 37.3)),
  "clip, turned down, re-encoded": fp.fingerprint(degrade(gain(slice(original, 30, 45), 0.2))),
  "clip with noise at ~10 dB SNR": fp.fingerprint(mix(slice(original, 5, 25), noise(9, 20 * SR, 0.25))),
  "clip under a voice-over": fp.fingerprint(mix(slice(original, 40, 58), voice(3, 18 * SR), 0.8)),
  "44.1 kHz upload, resampled": fp.fingerprint(slice(song(1, 60, 44100), 10, 30, 44100), 44100),
};
for (const [name, q] of Object.entries(cases)) {
  const s = fp.scoreMatch(q, ref);
  assert.ok(fp.isSameSound(s), `${name} should match: aligned=${s.aligned} coverage=${s.coverage.toFixed(3)}`);
  console.log(`  match   ${name.padEnd(32)} aligned=${String(s.aligned).padStart(4)} coverage=${s.coverage.toFixed(2)} at ${s.offsetSeconds.toFixed(1)}s`);
}
// The offset is found: a clip from 17.3 s in lines up 17.3 s into the reference (±1 frame).
const off = fp.scoreMatch(cases["20 s clip from 17.3 s in"], ref).offsetSeconds;
assert.ok(Math.abs(off - 17.3) < 0.1, `offset ${off}`);

let worst = 0;
for (let seed = 2; seed < 14; seed++) {
  const other = fp.fingerprint(slice(song(seed, 30), 0, 20));
  const s = fp.scoreMatch(other, ref);
  worst = Math.max(worst, s.aligned);
  assert.ok(!fp.isSameSound(s), `different song ${seed} must not match: aligned=${s.aligned}`);
}
for (const [name, q] of [["voice only", voice(5, 20 * SR)], ["noise only", noise(4, 20 * SR, 0.5)]]) {
  const s = fp.scoreMatch(fp.fingerprint(q), ref);
  worst = Math.max(worst, s.aligned);
  assert.ok(!fp.isSameSound(s), `${name} must not match: aligned=${s.aligned}`);
}
console.log(`  no match: 12 different songs, voice, noise — best chance alignment ${worst} (threshold ${fp.MATCH_MIN_ALIGNED})`);

// Silence has nothing to fingerprint.
assert.ok(fp.tooQuietToMatch(fp.fingerprint(new Float32Array(SR * 10))), "silence");

// The sampled lookup index shortlists the right sound from a short clip.
const refKeys = new Set(fp.indexKeys(ref.hashes).map((k) => k.key));
const clipKeys = fp.indexKeys(cases["clip, turned down, re-encoded"].hashes).map((k) => k.key);
const shared = clipKeys.filter((k) => refKeys.has(k)).length;
assert.ok(refKeys.size > 20 && refKeys.size < 200, `index entries per minute: ${refKeys.size}`);
assert.ok(shared >= 2, `a 15 s degraded clip still shares ${shared} sampled hashes`);
for (const k of fp.indexKeys(ref.hashes)) assert.ok(Number(k.bucket) >= 0 && Number(k.bucket) < fp.INDEX_BUCKETS);

// Storage round trip.
const packed = fp.packFingerprint(ref);
const back = fp.unpackFingerprint(packed);
assert.deepEqual(Array.from(back.hashes), Array.from(ref.hashes));
assert.deepEqual(Array.from(back.times), Array.from(ref.times));
assert.ok(packed.length < 200_000, "a minute of fingerprint fits easily in one document");

// WAV decoding: 16-bit stereo PCM, as Cloudinary delivers it.
function wav16(samplesL, samplesR, sr) {
  const n = samplesL.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samplesL[i])) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samplesR[i])) * 32767), 46 + i * 4);
  }
  return new Uint8Array(buf);
}
const clip = gain(slice(original, 12, 32), 0.5);
const decoded = fp.decodeWav(wav16(clip, clip, SR));
assert.equal(decoded.sampleRate, SR);
assert.equal(decoded.samples.length, clip.length);
assert.ok(Math.abs(decoded.samples[1000] - clip[1000]) < 1e-3);
assert.ok(fp.isSameSound(fp.scoreMatch(fp.fingerprint(decoded.samples, decoded.sampleRate), ref)), "decoded WAV matches");
assert.throws(() => fp.decodeWav(new Uint8Array(20)), /Not a WAV/);

console.log(`Audio fingerprint: ${ref.hashes.length} landmarks per minute, ${refKeys.size} indexed; trimmed, quiet, noisy, voiced-over and resampled copies match, different music never does.`);

"use strict";
/**
 * Pure parts of the 1:1 call engine (lib/webrtc.ts): Opus SDP tuning and connection-quality grading.
 * The media path itself is exercised in a real browser (two pages calling each other).
 */
const assert = require("node:assert/strict");
const { loadTs } = require("./ts-loader.cjs");

const stub = new Proxy({}, { get: () => () => {} });
const W = loadTs("lib/webrtc.ts", {
  "firebase/firestore": stub, "./firebase": { db: {} }, "./dms": stub, "./errorLogger": stub,
  "./notifications": stub, "@/types": { NotificationType: {} }, "./audioInput": stub, "./voiceEngine": stub,
});

// Opus: FEC on, DTX off, mono, 48 kbps cap; existing keys kept once, never duplicated.
{
  const sdp = ["v=0", "m=audio 9 UDP/TLS/RTP/SAVPF 111 0", "a=rtpmap:111 opus/48000/2", "a=fmtp:111 minptime=10;useinbandfec=0;usedtx=1", "a=rtpmap:0 PCMU/8000"].join("\r\n");
  const out = W.__test.tuneOpus(sdp);
  const fmtp = out.split("\r\n").find((l) => l.startsWith("a=fmtp:111"));
  assert.match(fmtp, /minptime=10/);
  assert.match(fmtp, /useinbandfec=1/);
  assert.match(fmtp, /usedtx=0/);
  assert.match(fmtp, /stereo=0/);
  assert.match(fmtp, /maxaveragebitrate=48000/);
  assert.equal((fmtp.match(/useinbandfec/g) || []).length, 1, "no duplicate keys");
  assert.equal(W.__test.tuneOpus(W.__test.tuneOpus(sdp)), out, "idempotent");
  // No fmtp line yet: one is added right after the rtpmap.
  const bare = W.__test.tuneOpus(["m=audio 9 RTP 111", "a=rtpmap:111 opus/48000/2"].join("\r\n")).split("\r\n");
  assert.match(bare[2], /^a=fmtp:111 .*useinbandfec=1/);
  // No Opus: untouched.
  assert.equal(W.__test.tuneOpus("m=audio 9 RTP 0\r\na=rtpmap:0 PCMU/8000"), "m=audio 9 RTP 0\r\na=rtpmap:0 PCMU/8000");
}

// Quality: good on a normal link, fair when delay/loss creep up, poor when speech breaks up.
{
  assert.equal(W.gradeQuality({ rttMs: 80, lossPct: 0.5, jitterMs: 10 }), "good");
  assert.equal(W.gradeQuality({}), "good");
  assert.equal(W.gradeQuality({ rttMs: 350 }), "fair");
  assert.equal(W.gradeQuality({ lossPct: 4 }), "fair");
  assert.equal(W.gradeQuality({ jitterMs: 50 }), "fair");
  assert.equal(W.gradeQuality({ rttMs: 700 }), "poor");
  assert.equal(W.gradeQuality({ lossPct: 12 }), "poor");
  assert.equal(W.gradeQuality({ jitterMs: 120, rttMs: 50 }), "poor");
}

// Calls placed from the Android app: older builds label video calls `mode: "video"`.
{
  assert.equal(W.callKindOf({ kind: "video" }), "video");
  assert.equal(W.callKindOf({ mode: "video" }), "video", "an app video call rings as video on the web");
  assert.equal(W.callKindOf({ mode: "audio" }), "voice");
  assert.equal(W.callKindOf({}), "voice");
  assert.equal(W.callKindOf(undefined), "voice");
  const fs = require("node:fs");
  assert.match(fs.readFileSync("components/messages/IncomingCallListener.tsx", "utf8"), /callKindOf\(data\)/);
  // A peer that never sends camera state (older app builds) has its camera inferred from its video track.
  assert.match(fs.readFileSync("lib/webrtc.ts", "utf8"), /remoteStateSeen \|\| this\.remoteState\.camera === !track\.muted/);
}

console.log("Call engine tests passed.");

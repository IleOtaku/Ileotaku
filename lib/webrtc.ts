/**
 * 1:1 voice and video calls. WebRTC with Firestore as the signalling channel (offer/answer/ICE
 * candidates relayed through `calls/{callId}`), media peer-to-peer (or through TURN when a NAT
 * blocks a direct path). Media is always encrypted (DTLS-SRTP).
 *
 * What makes these calls hold up on real networks:
 *  - Every call negotiates an audio track, a video transceiver and a small control data channel
 *    up front, so turning the camera on mid-call is a track swap, never a renegotiation.
 *  - The microphone goes through the voice engine (lib/voiceEngine.ts): on-device neural noise
 *    cancellation, levelling and a limiter.
 *  - If the connection drops (switching from Wi-Fi to mobile data, a tunnel), the caller restarts
 *    ICE and both sides reconnect without hanging up. The UI shows "Reconnecting…" meanwhile.
 *  - Quality is measured from WebRTC stats every two seconds (round-trip time, packet loss, jitter)
 *    and shown as signal bars, with a "Poor connection" hint.
 *  - Opus is tuned for speech: in-band FEC on, DTX off (quiet syllables aren't cut), mono.
 */
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
  type DocumentReference,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "./firebase";
import { addSystemMessage } from "./dms";
import { logError } from "./errorLogger";
import { createNotification } from "./notifications";
import { NotificationType } from "@/types";
import { acquirePreferredMicrophone, availableMicrophones, onMicrophoneDevicesChanged, preferredExternalMicrophone, trackDeviceId } from "./audioInput";
import { createVoicePipeline, shouldUseEngine, type VoicePipeline } from "./voiceEngine";

// STUN alone fails on symmetric NAT (common on mobile carriers), so a TURN relay is always
// configured. NEXT_PUBLIC_TURN_USERNAME / NEXT_PUBLIC_TURN_CREDENTIAL select the Metered.ca account;
// without them the Open Relay demo servers are used (rate-limited, fine for development).
const TURN_USERNAME = process.env.NEXT_PUBLIC_TURN_USERNAME;
const TURN_CREDENTIAL = process.env.NEXT_PUBLIC_TURN_CREDENTIAL;

const TURN_SERVERS: RTCIceServer[] =
  TURN_USERNAME && TURN_CREDENTIAL
    ? [
        "turn:a.relay.metered.ca:80",
        "turn:a.relay.metered.ca:80?transport=tcp",
        "turn:a.relay.metered.ca:443",
        "turn:a.relay.metered.ca:443?transport=tcp",
      ].map((urls) => ({ urls, username: TURN_USERNAME, credential: TURN_CREDENTIAL }))
    : [
        { urls: "turn:openrelay.metered.ca:80", username: "openrelayproject", credential: "openrelayproject" },
        { urls: "turn:openrelay.metered.ca:443", username: "openrelayproject", credential: "openrelayproject" },
        { urls: "turn:openrelay.metered.ca:443?transport=tcp", username: "openrelayproject", credential: "openrelayproject" },
      ];

/** 1:1 calls only — group calls use a LiveKit SFU room (lib/livekitGroupCall.ts). */
export const ICE_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }, ...TURN_SERVERS],
  iceCandidatePoolSize: 10,
};

export type CallStatus = "ringing" | "active" | "ended" | "declined" | "busy";
export type CallKind = "voice" | "video";
/** How the media path is doing, independent of the call's Firestore status. */
export type ConnectionPhase = "connecting" | "connected" | "reconnecting" | "failed";
export type CallQuality = "good" | "fair" | "poor";

export interface CallDoc {
  callId: string;
  callerUid: string;
  calleeUid: string;
  status: CallStatus;
  /** Absent on calls placed before video shipped: treat as "voice". Read through callKindOf(). */
  kind?: CallKind;
  /** The Android app's older name for the same thing ("audio" | "video"). */
  mode?: "audio" | "video";
  offer?: RTCSessionDescriptionInit;
  answer?: RTCSessionDescriptionInit;
  /** ICE restart after a network change: the caller writes a new offer with an increasing `n`, the
   * callee answers with the same `n`. */
  restartOffer?: { type: RTCSdpType; sdp: string; n: number };
  restartAnswer?: { type: RTCSdpType; sdp: string; n: number };
  startedAt: string;
  /** When the callee picked up — `duration` is measured from here, not from when it started ringing. */
  answeredAt?: string;
  endedAt?: string;
  /** Seconds. */
  duration?: number;
}

/** A call's media type, whichever app placed it: the website writes `kind`, older app builds `mode`. */
export function callKindOf(call: Pick<CallDoc, "kind" | "mode"> | null | undefined): CallKind {
  return call?.kind === "video" || call?.mode === "video" ? "video" : "voice";
}

/** What each side tells the other over the control channel. */
export interface PeerMediaState {
  camera: boolean;
  muted: boolean;
}

/** Mono Opus for speech: FEC for lost packets, DTX off so quiet speech isn't clipped. */
function tuneOpus(sdp: string): string {
  const lines = sdp.split("\r\n");
  const rtpmapIndex = lines.findIndex((l) => /^a=rtpmap:\d+ opus\/48000/i.test(l));
  if (rtpmapIndex === -1) return sdp;
  const opusPt = lines[rtpmapIndex].match(/^a=rtpmap:(\d+) opus/i)?.[1];
  if (!opusPt) return sdp;
  const fmtpIndex = lines.findIndex((l) => new RegExp(`^a=fmtp:${opusPt} `).test(l));
  const extra = "maxaveragebitrate=48000;stereo=0;useinbandfec=1;usedtx=0";
  if (fmtpIndex !== -1) {
    // Never emit duplicate fmtp keys: some implementations reject those lines.
    const existing = lines[fmtpIndex].slice(`a=fmtp:${opusPt} `.length);
    const kept = existing
      .split(";")
      .map((p) => p.trim())
      .filter((p) => p && !/^(maxaveragebitrate|stereo|useinbandfec|usedtx)=/i.test(p));
    lines[fmtpIndex] = `a=fmtp:${opusPt} ${[...kept, extra].join(";")}`;
  } else {
    lines.splice(rtpmapIndex + 1, 0, `a=fmtp:${opusPt} ${extra}`);
  }
  return lines.join("\r\n");
}

/** Exposed for tests. */
export const __test = { tuneOpus };

export function newCallId(): string {
  return crypto.randomUUID();
}

/** "denied" only when the browser is certain; Safari can't query, which reads as "prompt". */
async function checkPermission(name: "microphone" | "camera"): Promise<"granted" | "denied" | "prompt"> {
  try {
    if (!navigator.permissions?.query) return "prompt";
    const status = await navigator.permissions.query({ name: name as PermissionName });
    return status.state;
  } catch {
    return "prompt";
  }
}

export const checkMicrophonePermission = () => checkPermission("microphone");
export const checkCameraPermission = () => checkPermission("camera");

/** Grades a stats sample. Thresholds follow common VoIP guidance (ITU-T G.114 for delay). */
export function gradeQuality(sample: { rttMs?: number; lossPct?: number; jitterMs?: number }): CallQuality {
  const rtt = sample.rttMs ?? 0;
  const loss = sample.lossPct ?? 0;
  const jitter = sample.jitterMs ?? 0;
  if (rtt > 600 || loss > 8 || jitter > 80) return "poor";
  if (rtt > 300 || loss > 3 || jitter > 40) return "fair";
  return "good";
}

const VIDEO_CONSTRAINTS = (facingMode: "user" | "environment"): MediaTrackConstraints => ({
  facingMode,
  width: { ideal: 1280 },
  height: { ideal: 720 },
  frameRate: { ideal: 30, max: 30 },
});

const RECONNECT_GRACE_MS = 2500;
const RESTART_RETRY_MS = 8000;

export class WebRTCCall {
  private pc: RTCPeerConnection;
  /** The raw microphone. What's actually sent is `pipeline.track` (noise-cancelled). */
  private localStream: MediaStream | null = null;
  private pipeline: VoicePipeline | null = null;
  private audioSender: RTCRtpSender | null = null;
  private videoTransceiver: RTCRtpTransceiver | null = null;
  private cameraTrack: MediaStreamTrack | null = null;
  private facing: "user" | "environment" = "user";
  private control: RTCDataChannel;
  private callDocRef: DocumentReference;
  private callId: string;
  private role: "caller" | "callee" | null = null;
  private unsubCandidates: Unsubscribe | null = null;
  private unsubCallDoc: Unsubscribe | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private answerApplied = false;
  private restartN = 0;
  private handledRestartN = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private restartRetry: ReturnType<typeof setInterval> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private lastInbound: { lost: number; received: number } | null = null;
  private chat: { conversationId: string; callerName: string } | null = null;
  private summaryPosted = false;
  private unwatchMic: (() => void) | null = null;
  private switchingMic = false;
  private disposed = false;
  private remoteStream = new MediaStream();
  private remoteState: PeerMediaState = { camera: false, muted: false };
  /** Whether the other side has ever sent its state. App builds without the control channel never
   * do; their camera is then inferred from whether their video track is delivering frames. */
  private remoteStateSeen = false;

  /** True once getUserMedia has resolved and the mic track is on the peer connection. */
  micReady = false;
  kind: CallKind = "voice";
  phase: ConnectionPhase = "connecting";
  quality: CallQuality = "good";

  private listeners: {
    remoteStream?: (stream: MediaStream) => void;
    ended?: () => void;
    status?: (status: CallStatus) => void;
    micReady?: () => void;
    noise?: (on: boolean) => void;
    phase?: (phase: ConnectionPhase) => void;
    quality?: (quality: CallQuality) => void;
    remoteState?: (state: PeerMediaState) => void;
    localVideo?: (stream: MediaStream | null) => void;
  } = {};

  constructor(callId: string) {
    this.callId = callId;
    this.pc = new RTCPeerConnection(ICE_CONFIG);
    this.callDocRef = doc(db, "calls", callId);
    // Negotiated on both sides with the same id, so neither has to wait for the other to open it.
    this.control = this.pc.createDataChannel("control", { negotiated: true, id: 0 });
    this.control.onopen = () => this.sendState();
    this.control.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data)) as { t?: string } & Partial<PeerMediaState>;
        if (data.t === "state") {
          this.remoteStateSeen = true;
          this.remoteState = { camera: !!data.camera, muted: !!data.muted };
          this.listeners.remoteState?.(this.remoteState);
        }
      } catch {
        // Ignore malformed control messages.
      }
    };

    this.pc.oniceconnectionstatechange = () => {
      const state = this.pc.iceConnectionState;
      console.log("[webrtc] ICE connection state:", state, "callId:", this.callId);
      if (state === "connected" || state === "completed") {
        this.clearReconnect();
        this.setPhase("connected");
      } else if (state === "disconnected") {
        // Often recovers by itself within a second or two (a brief Wi-Fi blip).
        if (!this.reconnectTimer) this.reconnectTimer = setTimeout(() => this.beginReconnect(), RECONNECT_GRACE_MS);
      } else if (state === "failed") {
        this.beginReconnect();
      }
    };
    this.pc.onconnectionstatechange = () => {
      console.log("[webrtc] connection state:", this.pc.connectionState, "callId:", this.callId);
    };

    this.pc.ontrack = (event) => {
      const track = event.track;
      if (track.kind === "video") {
        const infer = () => {
          if (this.remoteStateSeen || this.remoteState.camera === !track.muted) return;
          this.remoteState = { ...this.remoteState, camera: !track.muted };
          this.listeners.remoteState?.(this.remoteState);
        };
        track.addEventListener("mute", infer);
        track.addEventListener("unmute", infer);
        infer();
      }
      if (!this.remoteStream.getTracks().some((t) => t.id === track.id)) this.remoteStream.addTrack(track);
      // A fresh MediaStream object makes React and <video> notice the change.
      this.remoteStream = new MediaStream(this.remoteStream.getTracks());
      this.listeners.remoteStream?.(this.remoteStream);
    };
  }

  /* ------------------------------- media ------------------------------- */

  private async openMic(): Promise<void> {
    const useEngine = await shouldUseEngine(1500);
    let stream: MediaStream;
    try {
      stream = await acquirePreferredMicrophone("call", useEngine ? { noiseSuppression: false } : {});
    } catch (error) {
      console.error("[webrtc] getUserMedia failed:", error);
      throw error;
    }
    this.localStream = stream;
    const pipeline = await createVoicePipeline(stream, "call", { denoise: useEngine });
    this.pipeline = pipeline;
    const outgoing = pipeline.processed ? pipeline.stream : stream;
    const track = outgoing.getAudioTracks()[0];
    track.contentHint = "speech";
    this.audioSender = this.pc.addTrack(track, outgoing);
    try {
      const params = this.audioSender.getParameters();
      if (params.encodings?.length) {
        params.encodings = params.encodings.map((e) => ({ ...e, maxBitrate: 48000, priority: "high" as RTCPriorityType, networkPriority: "high" as RTCPriorityType }));
        await this.audioSender.setParameters(params);
      }
    } catch {
      // Some Safari versions reject encoding overrides; the SDP tuning still applies.
    }
    // If the engine stalls, send the raw microphone instead of silence.
    pipeline.onFailure(() => {
      const raw = this.localStream?.getAudioTracks()[0];
      const muted = this.pipeline ? !this.pipeline.track.enabled : false;
      if (!raw || !this.audioSender || this.disposed) return;
      raw.enabled = !muted;
      void raw.applyConstraints({ ...raw.getConstraints(), noiseSuppression: true }).catch(() => {});
      void this.audioSender.replaceTrack(raw).catch(() => {});
      this.pipeline?.close({ stopInput: false });
      this.pipeline = null;
      this.listeners.noise?.(false);
    });
    pipeline.onDenoiseLost(() => this.listeners.noise?.(false));
    this.unwatchMic = onMicrophoneDevicesChanged(() => {
      void this.refreshMicrophone();
    });
    this.micReady = true;
    this.listeners.micReady?.();
  }

  /** Hot-plug a headset, or fall back when it disconnects, without renegotiating. */
  private async refreshMicrophone(): Promise<void> {
    if (this.switchingMic || this.disposed || !this.localStream) return;
    this.switchingMic = true;
    try {
      const devices = await availableMicrophones();
      const selectedId = trackDeviceId(this.localStream);
      const preferred = preferredExternalMicrophone(devices);
      if (preferred ? preferred.deviceId === selectedId : !selectedId || devices.some((d) => d.deviceId === selectedId)) return;
      const replacement = await acquirePreferredMicrophone("call", this.pipeline?.denoising ? { noiseSuppression: false } : {});
      if (this.disposed || !this.localStream || trackDeviceId(this.localStream) === trackDeviceId(replacement)) {
        replacement.getTracks().forEach((t) => t.stop());
        return;
      }
      if (this.pipeline?.processed) {
        // Same outgoing track; only the engine's input changes.
        this.pipeline.replaceInput(replacement);
        this.localStream = replacement;
        return;
      }
      const nextTrack = replacement.getAudioTracks()[0];
      const oldTrack = this.audioSender?.track;
      if (!nextTrack || !this.audioSender || !oldTrack) {
        replacement.getTracks().forEach((t) => t.stop());
        return;
      }
      nextTrack.contentHint = "speech";
      nextTrack.enabled = oldTrack.enabled; // keep mute through device swaps
      await this.audioSender.replaceTrack(nextTrack);
      const previous = this.localStream;
      this.localStream = replacement;
      previous.getTracks().forEach((t) => t.stop());
    } catch (error) {
      console.warn("[webrtc] Could not change microphone; keeping existing audio.", error);
    } finally {
      this.switchingMic = false;
    }
  }

  /** Every call carries a video transceiver from the start so the camera can join later. */
  private ensureVideoTransceiver(): void {
    if (this.videoTransceiver) return;
    const existing = this.pc.getTransceivers().find((t) => t.receiver.track?.kind === "video");
    this.videoTransceiver = existing ?? this.pc.addTransceiver("video", { direction: "sendrecv" });
    try {
      this.videoTransceiver.direction = "sendrecv";
    } catch {
      // Already stopped.
    }
  }

  private async tuneVideoSender(): Promise<void> {
    const sender = this.videoTransceiver?.sender;
    if (!sender) return;
    try {
      const params = sender.getParameters();
      if (params.encodings?.length) {
        params.encodings = params.encodings.map((e) => ({ ...e, maxBitrate: 1_200_000, maxFramerate: 30 }));
        // Keep motion smooth on weak links; resolution drops before frame rate.
        (params as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference = "maintain-framerate";
        await sender.setParameters(params);
      }
    } catch {
      // Optional tuning.
    }
  }

  get cameraOn(): boolean {
    return !!this.cameraTrack && this.cameraTrack.readyState === "live";
  }

  get facingMode(): "user" | "environment" {
    return this.facing;
  }

  /** Turns the camera on or off. Resolves to the resulting state. */
  async setCamera(on: boolean): Promise<boolean> {
    this.ensureVideoTransceiver();
    const sender = this.videoTransceiver!.sender;
    if (!on) {
      await sender.replaceTrack(null).catch(() => {});
      this.cameraTrack?.stop();
      this.cameraTrack = null;
      this.listeners.localVideo?.(null);
      this.sendState();
      return false;
    }
    if (this.cameraOn) return true;
    const stream = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS(this.facing), audio: false });
    if (this.disposed) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    const track = stream.getVideoTracks()[0];
    track.contentHint = "motion";
    this.cameraTrack = track;
    await sender.replaceTrack(track);
    await this.tuneVideoSender();
    this.listeners.localVideo?.(new MediaStream([track]));
    this.sendState();
    return true;
  }

  /** Front/back camera on phones. */
  async flipCamera(): Promise<void> {
    if (!this.cameraOn) return;
    const next = this.facing === "user" ? "environment" : "user";
    // Some phones can't open two cameras at once: stop the old one first.
    this.cameraTrack?.stop();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS(next), audio: false });
      const track = stream.getVideoTracks()[0];
      track.contentHint = "motion";
      await this.videoTransceiver?.sender.replaceTrack(track);
      this.cameraTrack = track;
      this.facing = next;
      this.listeners.localVideo?.(new MediaStream([track]));
    } catch (error) {
      console.warn("[webrtc] Couldn't switch camera.", error);
      // Reopen the camera we had.
      this.cameraTrack = null;
      await this.setCamera(true).catch(() => {});
    }
  }

  private sendState(): void {
    if (this.control.readyState !== "open") return;
    const state: PeerMediaState & { t: string } = {
      t: "state",
      camera: this.cameraOn,
      muted: !(this.audioSender?.track?.enabled ?? true),
    };
    try {
      this.control.send(JSON.stringify(state));
    } catch {
      // Channel closing.
    }
  }

  /* ------------------------------- signalling ------------------------------- */

  private async addRemoteCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc.remoteDescription) {
      this.pendingCandidates.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
      // Candidates from before an ICE restart are expected to be rejected.
      console.warn("[webrtc] addIceCandidate failed:", error);
    }
  }

  private async flushPendingCandidates(): Promise<void> {
    const queued = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const candidate of queued) await this.addRemoteCandidate(candidate);
  }

  private listenForCandidates(collectionName: "callerCandidates" | "calleeCandidates"): void {
    this.unsubCandidates = onSnapshot(collection(this.callDocRef, collectionName), (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type === "added") void this.addRemoteCandidate(change.doc.data() as RTCIceCandidateInit);
      });
    });
  }

  private sendCandidatesTo(collectionName: "callerCandidates" | "calleeCandidates"): void {
    const target = collection(this.callDocRef, collectionName);
    this.pc.onicecandidate = (event) => {
      if (event.candidate) addDoc(target, event.candidate.toJSON()).catch(() => {});
    };
  }

  private setPhase(phase: ConnectionPhase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.listeners.phase?.(phase);
    if (phase === "connected") this.startStats();
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.restartRetry) clearInterval(this.restartRetry);
    this.restartRetry = null;
  }

  /** Network dropped: show "Reconnecting…" and (caller only, to avoid both sides offering at once)
   * restart ICE, retrying until it connects or someone hangs up. */
  private beginReconnect(): void {
    if (this.disposed) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.phase === "connecting" && !this.answerApplied && this.role === "caller") return;
    this.setPhase("reconnecting");
    if (this.role !== "caller" || this.restartRetry) return;
    void this.restartIce();
    this.restartRetry = setInterval(() => {
      if (this.phase === "connected" || this.disposed) return this.clearReconnect();
      void this.restartIce();
    }, RESTART_RETRY_MS);
  }

  private async restartIce(): Promise<void> {
    try {
      const offer = await this.pc.createOffer({ iceRestart: true });
      offer.sdp = offer.sdp ? tuneOpus(offer.sdp) : offer.sdp;
      await this.pc.setLocalDescription(offer);
      this.restartN += 1;
      await updateDoc(this.callDocRef, { restartOffer: { type: offer.type, sdp: offer.sdp ?? "", n: this.restartN } });
    } catch (error) {
      console.warn("[webrtc] ICE restart failed to start:", error);
    }
  }

  private async answerRestart(offer: NonNullable<CallDoc["restartOffer"]>): Promise<void> {
    if (offer.n <= this.handledRestartN) return;
    this.handledRestartN = offer.n;
    try {
      this.setPhase("reconnecting");
      await this.pc.setRemoteDescription({ type: offer.type, sdp: offer.sdp });
      const answer = await this.pc.createAnswer();
      answer.sdp = answer.sdp ? tuneOpus(answer.sdp) : answer.sdp;
      await this.pc.setLocalDescription(answer);
      await updateDoc(this.callDocRef, { restartAnswer: { type: answer.type, sdp: answer.sdp ?? "", n: offer.n } });
    } catch (error) {
      console.warn("[webrtc] Couldn't answer ICE restart:", error);
    }
  }

  /* ------------------------------- stats ------------------------------- */

  private startStats(): void {
    if (this.statsTimer) return;
    this.statsTimer = setInterval(() => void this.sampleStats(), 2000);
  }

  private async sampleStats(): Promise<void> {
    if (this.disposed) return;
    try {
      const report = await this.pc.getStats();
      let rttMs: number | undefined;
      let jitterMs: number | undefined;
      let lost = 0;
      let received = 0;
      report.forEach((s) => {
        const stat = s as RTCStats & Record<string, unknown>;
        if (stat.type === "candidate-pair" && stat.nominated && typeof stat.currentRoundTripTime === "number") {
          rttMs = (stat.currentRoundTripTime as number) * 1000;
        }
        if (stat.type === "inbound-rtp" && stat.kind === "audio") {
          lost += Number(stat.packetsLost ?? 0);
          received += Number(stat.packetsReceived ?? 0);
          if (typeof stat.jitter === "number") jitterMs = (stat.jitter as number) * 1000;
        }
      });
      let lossPct = 0;
      if (this.lastInbound) {
        const dl = lost - this.lastInbound.lost;
        const dr = received - this.lastInbound.received;
        lossPct = dl + dr > 0 ? (Math.max(0, dl) / (Math.max(0, dl) + Math.max(0, dr))) * 100 : 0;
      }
      this.lastInbound = { lost, received };
      const quality = gradeQuality({ rttMs, lossPct, jitterMs });
      if (quality !== this.quality) {
        this.quality = quality;
        this.listeners.quality?.(quality);
      }
    } catch {
      // Stats are best-effort.
    }
  }

  /* ------------------------------- call flow ------------------------------- */

  setChatContext(conversationId: string, callerName: string): void {
    this.chat = { conversationId, callerName };
  }

  private async postSummary(outcome: "missed" | "declined" | "completed", durationSeconds = 0): Promise<void> {
    if (!this.chat || this.summaryPosted) return;
    this.summaryPosted = true;
    const m = Math.floor(durationSeconds / 60);
    const s = String(durationSeconds % 60).padStart(2, "0");
    const icon = this.kind === "video" ? "📹" : "📞";
    const label = this.kind === "video" ? "video call" : "voice call";
    const text =
      outcome === "missed"
        ? `${icon} Missed ${label} from ${this.chat.callerName}`
        : outcome === "declined"
          ? `${icon} ${label[0].toUpperCase()}${label.slice(1)} declined`
          : `${icon} ${label[0].toUpperCase()}${label.slice(1)} · ${m}:${s}`;
    await addSystemMessage(this.chat.conversationId, text);
  }

  /** Caller: opens the mic (and camera for video), writes the ringing call with its offer, and
   * listens for the answer. */
  async startCall(localUid: string, remoteUid: string, kind: CallKind = "voice"): Promise<string> {
    this.role = "caller";
    this.kind = kind;
    try {
      await this.openMic();
      this.ensureVideoTransceiver();
      if (kind === "video") await this.setCamera(true).catch((error) => console.warn("[webrtc] Camera unavailable; calling with voice.", error));
      this.sendCandidatesTo("callerCandidates");

      const offer = await this.pc.createOffer();
      offer.sdp = offer.sdp ? tuneOpus(offer.sdp) : offer.sdp;
      await this.pc.setLocalDescription(offer);

      await setDoc(this.callDocRef, {
        callId: this.callId,
        callerUid: localUid,
        calleeUid: remoteUid,
        status: "ringing",
        kind,
        offer: { type: offer.type, sdp: offer.sdp },
        startedAt: new Date().toISOString(),
      } satisfies CallDoc);

      createNotification(
        remoteUid,
        NotificationType.INCOMING_CALL,
        kind === "video" ? `📹 ${this.chat?.callerName ?? "Someone"} is video calling you` : `📞 ${this.chat?.callerName ?? "Someone"} is calling you`,
        "Open ÍléOtaku to answer.",
        "/messages"
      ).catch(() => {});

      this.unsubCallDoc = onSnapshot(this.callDocRef, async (snap) => {
        const data = snap.data() as CallDoc | undefined;
        if (!data) return;
        this.listeners.status?.(data.status);
        if (data.status === "active" && data.answer && !this.answerApplied) {
          this.answerApplied = true;
          try {
            await this.pc.setRemoteDescription(new RTCSessionDescription(data.answer));
            await this.flushPendingCandidates();
          } catch (error) {
            console.error("[webrtc] setRemoteDescription(answer) failed:", error);
          }
        }
        if (data.restartAnswer && data.restartAnswer.n === this.restartN && this.pc.signalingState === "have-local-offer") {
          await this.pc.setRemoteDescription({ type: data.restartAnswer.type, sdp: data.restartAnswer.sdp }).catch((error) => {
            console.warn("[webrtc] Couldn't apply ICE restart answer:", error);
          });
        }
        if (data.status === "declined") this.postSummary("declined").catch(() => {});
        if (data.status === "busy") this.postSummary("missed").catch(() => {});
        if (data.status === "ended") {
          if (data.answeredAt) this.postSummary("completed", data.duration ?? 0).catch(() => {});
          else this.postSummary("missed").catch(() => {});
        }
        if (data.status === "declined" || data.status === "ended" || data.status === "busy") this.listeners.ended?.();
      });
      this.listenForCandidates("calleeCandidates");
      return this.callId;
    } catch (error) {
      await logError(error, { operation: "webrtc.startCall", localUid, remoteUid });
      throw error;
    }
  }

  /** Callee: answers the offer (camera on if `video`), flips the call to "active". */
  async answerCall(callId: string, options: { video?: boolean } = {}): Promise<void> {
    this.role = "callee";
    try {
      const snap = await getDoc(this.callDocRef);
      const data = snap.data() as CallDoc | undefined;
      if (!data?.offer || data.status !== "ringing") throw new Error("This call is no longer available.");
      this.kind = callKindOf(data);

      await this.openMic();
      this.sendCandidatesTo("calleeCandidates");
      await this.pc.setRemoteDescription(new RTCSessionDescription(data.offer));
      await this.flushPendingCandidates();
      this.ensureVideoTransceiver();
      if (options.video) await this.setCamera(true).catch((error) => console.warn("[webrtc] Camera unavailable; answering with voice.", error));

      const answer = await this.pc.createAnswer();
      answer.sdp = answer.sdp ? tuneOpus(answer.sdp) : answer.sdp;
      await this.pc.setLocalDescription(answer);

      await updateDoc(this.callDocRef, {
        status: "active",
        answeredAt: new Date().toISOString(),
        answer: { type: answer.type, sdp: answer.sdp },
      });

      this.listenForCandidates("callerCandidates");
      this.unsubCallDoc = onSnapshot(this.callDocRef, (docSnap) => {
        const d = docSnap.data() as CallDoc | undefined;
        if (!d) return;
        this.listeners.status?.(d.status);
        if (d.restartOffer) void this.answerRestart(d.restartOffer);
        if (d.status === "ended") this.listeners.ended?.();
      });
    } catch (error) {
      await logError(error, { operation: "webrtc.answerCall", callId });
      throw error;
    }
  }

  /** Callee hangs up before answering. */
  async declineCall(): Promise<void> {
    await updateDoc(this.callDocRef, { status: "declined", endedAt: new Date().toISOString() }).catch(() => {});
    this.cleanup();
  }

  /** Callee is already on another call. */
  async rejectBusy(): Promise<void> {
    await updateDoc(this.callDocRef, { status: "busy", endedAt: new Date().toISOString() }).catch(() => {});
    this.cleanup();
  }

  async endCall(): Promise<void> {
    try {
      const snap = await getDoc(this.callDocRef);
      const data = snap.data() as CallDoc | undefined;
      const startedAtMs = data?.answeredAt ? Date.parse(data.answeredAt) : data?.startedAt ? Date.parse(data.startedAt) : Date.now();
      const duration = Math.max(0, Math.round((Date.now() - startedAtMs) / 1000));
      if (data && data.status !== "ended" && data.status !== "declined" && data.status !== "busy") {
        await updateDoc(this.callDocRef, { status: "ended", endedAt: new Date().toISOString(), duration }).catch(() => {});
      }
      if (data?.answeredAt) this.postSummary("completed", duration).catch(() => {});
      else this.postSummary("missed").catch(() => {});
    } finally {
      this.cleanup();
    }
  }

  /** Best-effort tidy-up of the candidate subcollections. */
  async cleanupSignalingDocs(): Promise<void> {
    try {
      const [callerCandidates, calleeCandidates] = await Promise.all([
        getDocs(collection(this.callDocRef, "callerCandidates")),
        getDocs(collection(this.callDocRef, "calleeCandidates")),
      ]);
      await Promise.all([...callerCandidates.docs.map((d) => deleteDoc(d.ref)), ...calleeCandidates.docs.map((d) => deleteDoc(d.ref))]);
    } catch {
      // Non-fatal.
    }
  }

  dispose(): void {
    this.cleanup();
  }

  private cleanup(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearReconnect();
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.statsTimer = null;
    this.unwatchMic?.();
    this.unwatchMic = null;
    this.pipeline?.close();
    this.pipeline = null;
    this.localStream?.getTracks().forEach((track) => track.stop());
    this.cameraTrack?.stop();
    this.cameraTrack = null;
    this.pc.getSenders().forEach((sender) => sender.track?.stop());
    try {
      this.control.close();
    } catch {
      // Already closed.
    }
    this.pc.close();
    this.unsubCandidates?.();
    this.unsubCallDoc?.();
  }

  /* ------------------------------- controls ------------------------------- */

  /** Toggles the mic and returns the new muted state (true = now muted). */
  toggleMute(): boolean {
    const track = this.audioSender?.track ?? this.localStream?.getAudioTracks()[0];
    if (!track) return false;
    track.enabled = !track.enabled;
    this.sendState();
    return !track.enabled;
  }

  get noiseCancellation(): boolean {
    return !!this.pipeline?.denoising;
  }

  /** False hides the toggle (this browser can't run the engine). */
  get noiseCancellationAvailable(): boolean {
    return !!this.pipeline?.processed;
  }

  async setNoiseCancellation(on: boolean): Promise<boolean> {
    const result = this.pipeline ? await this.pipeline.setDenoise(on) : false;
    this.listeners.noise?.(result);
    return result;
  }

  get peerState(): PeerMediaState {
    return this.remoteState;
  }

  onRemoteStream(callback: (stream: MediaStream) => void): void {
    this.listeners.remoteStream = callback;
    if (this.remoteStream.getTracks().length) callback(this.remoteStream);
  }

  onMicReady(callback: () => void): void {
    this.listeners.micReady = callback;
    if (this.micReady) callback();
  }

  onCallEnded(callback: () => void): void {
    this.listeners.ended = callback;
  }

  onStatusChange(callback: (status: CallStatus) => void): void {
    this.listeners.status = callback;
  }

  onNoiseCancellationChange(callback: (on: boolean) => void): void {
    this.listeners.noise = callback;
  }

  onPhaseChange(callback: (phase: ConnectionPhase) => void): void {
    this.listeners.phase = callback;
  }

  onQualityChange(callback: (quality: CallQuality) => void): void {
    this.listeners.quality = callback;
  }

  onRemoteState(callback: (state: PeerMediaState) => void): void {
    this.listeners.remoteState = callback;
    callback(this.remoteState);
  }

  onLocalVideo(callback: (stream: MediaStream | null) => void): void {
    this.listeners.localVideo = callback;
    if (this.cameraTrack) callback(new MediaStream([this.cameraTrack]));
  }
}

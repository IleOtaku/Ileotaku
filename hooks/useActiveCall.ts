import { create } from "zustand";
import type { CallKind, CallQuality, CallStatus, ConnectionPhase, PeerMediaState, WebRTCCall } from "@/lib/webrtc";

export type CallDirection = "outgoing" | "incoming";

export interface ActiveCallPeer {
  uid: string;
  displayName: string;
  photoURL?: string;
}

interface ActiveCallState {
  callId: string | null;
  call: WebRTCCall | null;
  peer: ActiveCallPeer | null;
  direction: CallDirection | null;
  kind: CallKind;
  status: CallStatus | null;
  phase: ConnectionPhase;
  quality: CallQuality;
  minimized: boolean;
  remoteStream: MediaStream | null;
  localVideo: MediaStream | null;
  remoteState: PeerMediaState;
  muted: boolean;
  noiseCancellation: boolean;
  start: (callId: string, call: WebRTCCall, peer: ActiveCallPeer, direction: CallDirection, status: CallStatus, kind?: CallKind) => void;
  setStatus: (status: CallStatus) => void;
  setRemoteStream: (stream: MediaStream) => void;
  setMuted: (muted: boolean) => void;
  minimize: () => void;
  restore: () => void;
  reset: () => void;
}

const idle = {
  callId: null,
  call: null,
  peer: null,
  direction: null,
  kind: "voice" as CallKind,
  status: null,
  phase: "connecting" as ConnectionPhase,
  quality: "good" as CallQuality,
  minimized: false,
  remoteStream: null,
  localVideo: null,
  remoteState: { camera: false, muted: false },
  muted: false,
  noiseCancellation: false,
};

/**
 * The one 1:1 call in progress, held outside any component tree so IncomingCallListener (app-wide),
 * CallUI (the screen and the floating pip) and the DM thread that placed the call all share it.
 * `start` wires the call's events into this store, so every view reads the same state.
 */
export const useActiveCall = create<ActiveCallState>((set, get) => ({
  ...idle,
  start: (callId, call, peer, direction, status, kind = "voice") => {
    set({ ...idle, callId, call, peer, direction, status, kind });
    const same = () => get().call === call;
    call.onRemoteStream((remoteStream) => same() && set({ remoteStream }));
    call.onStatusChange((s) => same() && set({ status: s }));
    call.onPhaseChange((phase) => same() && set({ phase }));
    call.onQualityChange((quality) => same() && set({ quality }));
    call.onRemoteState((remoteState) => same() && set({ remoteState }));
    call.onLocalVideo((localVideo) => same() && set({ localVideo }));
    call.onNoiseCancellationChange((noiseCancellation) => same() && set({ noiseCancellation }));
    call.onMicReady(() => same() && set({ noiseCancellation: call.noiseCancellation }));
  },
  setStatus: (status) => set({ status }),
  setRemoteStream: (remoteStream) => set({ remoteStream }),
  setMuted: (muted) => set({ muted }),
  minimize: () => set({ minimized: true }),
  restore: () => set({ minimized: false }),
  reset: () => set({ ...idle }),
}));

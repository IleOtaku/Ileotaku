"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import {
  AudioLines,
  AudioLinesOff,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { useActiveCall } from "@/hooks/useActiveCall";
import { useRingtone } from "@/hooks/useRingtone";
import { playCallEndedSound } from "@/lib/notificationSounds";
import { checkCameraPermission, checkMicrophonePermission, type CallQuality } from "@/lib/webrtc";
import { primeVoiceEngine, voiceContext } from "@/lib/voiceEngine";
import { cn } from "@/lib/utils";

/** How long an unanswered outgoing call rings before it's ended as "missed". */
const RING_TIMEOUT_MS = 45_000;
/** Video calls tuck the controls away after this long without a tap. */
const CONTROLS_HIDE_MS = 4000;

function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** Signal bars from the live call quality. */
function QualityBars({ quality }: { quality: CallQuality }) {
  const lit = quality === "good" ? 3 : quality === "fair" ? 2 : 1;
  const colour = quality === "good" ? "bg-emerald-400" : quality === "fair" ? "bg-amber-400" : "bg-red-500";
  return (
    <span className="inline-flex h-3 items-end gap-[2px]" aria-label={`Connection ${quality}`} data-testid="call-quality" data-quality={quality}>
      {[0, 1, 2].map((i) => (
        <span key={i} className={cn("w-[3px] rounded-sm", i < lit ? colour : "bg-white/25")} style={{ height: `${(i + 1) * 33}%` }} />
      ))}
    </span>
  );
}

/** Plays a MediaStream into a <video>. Re-attaches whenever the element or stream changes. */
function StreamVideo({ stream, mirrored, className, muted = true }: { stream: MediaStream | null; mirrored?: boolean; className?: string; muted?: boolean }) {
  const ref = useCallback(
    (el: HTMLVideoElement | null) => {
      if (!el) return;
      if (el.srcObject !== stream) el.srcObject = stream;
      if (stream && el.paused) el.play().catch(() => {});
    },
    [stream]
  );
  return <video ref={ref} autoPlay playsInline muted={muted} className={cn("object-cover", mirrored && "-scale-x-100", className)} />;
}

function ControlButton({
  label,
  active,
  danger,
  onClick,
  children,
  testId,
  pressed,
}: {
  label: string;
  active?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
  testId?: string;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      aria-pressed={pressed}
      data-testid={testId}
      className="group flex w-16 flex-col items-center gap-1.5 outline-none"
    >
      <span
        className={cn(
          "flex h-14 w-14 items-center justify-center rounded-full transition-all duration-200 group-active:scale-90 group-focus-visible:ring-2 group-focus-visible:ring-gold",
          danger
            ? "bg-red-500 text-white shadow-[0_8px_24px_rgba(239,68,68,0.45)] hover:bg-red-600"
            : active
              ? "bg-ivory text-bg"
              : "bg-white/12 text-ivory backdrop-blur-md hover:bg-white/20"
        )}
      >
        {children}
      </span>
      <span className="max-w-full truncate font-noto text-[11px] text-ivory/75">{label}</span>
    </button>
  );
}

/**
 * The 1:1 call screen: incoming (decline/accept), outgoing (calling…), and the call itself — voice
 * with a live voice-reactive avatar, or video with the other person full-screen and you in a corner
 * (tap the corner to swap). Minimizes to a floating pill so the app stays usable. Mounted by
 * IncomingCallListener whenever a call exists.
 */
export default function CallUI() {
  const {
    call,
    peer,
    direction,
    kind,
    status,
    phase,
    quality,
    minimized,
    remoteStream,
    localVideo,
    remoteState,
    muted,
    noiseCancellation,
    setMuted,
    minimize,
    restore,
    reset,
  } = useActiveCall();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [requestingMic, setRequestingMic] = useState(false);
  const [micReady, setMicReady] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [swapped, setSwapped] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [outputId, setOutputId] = useState<string>("");
  const [outputMenu, setOutputMenu] = useState(false);
  const connectedAtRef = useRef<number | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useRingtone(status === "ringing" && !minimized);

  useEffect(() => {
    if (!call) return;
    // Fires straight away if the mic is already open.
    call.onMicReady(() => {
      setMicReady(true);
      useActiveCall.setState({ noiseCancellation: call.noiseCancellation });
    });
    call.onCallEnded(() => {
      playCallEndedSound();
      const spoken = connectedAtRef.current ? Math.floor((Date.now() - connectedAtRef.current) / 1000) : 0;
      toast(spoken ? `Call ended · ${formatDuration(spoken)}` : useActiveCall.getState().status === "busy" ? "They're on another call." : "Call ended.");
      reset();
    });
  }, [call, reset]);

  // An outgoing call nobody picks up rings out after 45 seconds. Ending it through endCall() is what
  // logs "Missed call" into the conversation.
  useEffect(() => {
    if (!call || status !== "ringing" || direction !== "outgoing") return;
    const timer = setTimeout(() => {
      toast("No answer.");
      call.endCall().finally(() => reset());
    }, RING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [call, status, direction, reset]);

  // The remote audio element is always mounted (from the first ring), so audio that arrives before
  // the status flips to "active" is never lost. It's a callback ref because the pip and full-screen
  // layouts mount different elements.
  const attachRemoteAudio = useCallback(
    (el: HTMLAudioElement | null) => {
      audioRef.current = el;
      if (!el || !remoteStream) return;
      if (el.srcObject !== remoteStream) el.srcObject = remoteStream;
      if (el.paused) el.play().catch((error) => console.warn("[webrtc] remote audio play() blocked:", error));
    },
    [remoteStream]
  );

  useEffect(() => {
    if (status === "active" && connectedAtRef.current === null) connectedAtRef.current = Date.now();
    if (status !== "active") return;
    const interval = setInterval(() => {
      if (connectedAtRef.current) setSeconds(Math.floor((Date.now() - connectedAtRef.current) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [status]);

  // Voice-reactive rings: the other person's loudness drives a CSS variable, no re-renders.
  useEffect(() => {
    const ctx = voiceContext();
    const audioTrack = remoteStream?.getAudioTracks()[0];
    if (!ctx || !audioTrack || status !== "active") return;
    let raf = 0;
    let source: MediaStreamAudioSourceNode | null = null;
    try {
      source = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      let smooth = 0;
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const level = Math.min(1, Math.sqrt(sum / buf.length) * 6);
        smooth = smooth * 0.8 + level * 0.2;
        ringRef.current?.style.setProperty("--voice", smooth.toFixed(3));
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Cosmetic only.
    }
    return () => {
      cancelAnimationFrame(raf);
      source?.disconnect();
    };
  }, [remoteStream, status]);

  // Keep the screen awake during a call.
  useEffect(() => {
    if (!call) return;
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request("screen").then((l) => (lock = l)).catch(() => {});
    return () => void lock?.release().catch(() => {});
  }, [call]);

  // Audio output choice (headphones / speakers) where the browser allows it.
  useEffect(() => {
    if (!call || typeof HTMLMediaElement === "undefined" || !("setSinkId" in HTMLMediaElement.prototype)) return;
    const load = () =>
      navigator.mediaDevices
        ?.enumerateDevices()
        .then((devices) => setOutputs(devices.filter((d) => d.kind === "audiooutput" && d.deviceId && d.label)))
        .catch(() => {});
    void load();
    navigator.mediaDevices?.addEventListener?.("devicechange", load);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", load);
  }, [call, micReady]);

  const showVideo = !!remoteState.camera && !!remoteStream?.getVideoTracks().length;
  const videoLayout = showVideo || !!localVideo;

  const pokeControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (videoLayout && status === "active") hideTimer.current = setTimeout(() => setControlsVisible(false), CONTROLS_HIDE_MS);
  }, [videoLayout, status]);

  // Show the controls whenever the layout changes or the call comes back from the pip.
  useEffect(() => {
    if (minimized) return;
    pokeControls();
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [pokeControls, minimized]);

  // Desktop shortcuts: M mutes, Esc minimizes.
  useEffect(() => {
    if (!call || minimized) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (e.key === "Escape" && status === "active") minimize();
      if ((e.key === "m" || e.key === "M") && status === "active") setMuted(call.toggleMute());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [call, minimized, status, minimize, setMuted]);

  if (!call || !peer) return null;

  const remoteAudio = <audio ref={attachRemoteAudio} autoPlay playsInline className="hidden" />;
  const isVideoCall = kind === "video";
  const kindLabel = isVideoCall ? "video call" : "voice call";

  async function handleAccept(withVideo: boolean) {
    if (!call) return;
    primeVoiceEngine();
    if ((await checkMicrophonePermission()) === "denied") {
      toast.error("Please enable microphone access in your browser settings to answer calls.");
      return;
    }
    if (withVideo && (await checkCameraPermission()) === "denied") {
      toast("Camera access is blocked, so you'll join with voice only.");
      withVideo = false;
    }
    setRequestingMic(true);
    try {
      await call.answerCall(useActiveCall.getState().callId ?? "", { video: withVideo });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't answer this call.");
      reset();
    } finally {
      setRequestingMic(false);
    }
  }

  async function handleDecline() {
    await call?.declineCall();
    reset();
  }

  async function handleEnd() {
    await call?.endCall();
    reset();
  }

  async function toggleCamera() {
    if (!call || cameraBusy) return;
    setCameraBusy(true);
    try {
      await call.setCamera(!call.cameraOn);
    } catch {
      toast.error("Couldn't open your camera. Check camera permissions.");
    } finally {
      setCameraBusy(false);
    }
  }

  async function toggleNoise() {
    if (!call) return;
    const on = await call.setNoiseCancellation(!noiseCancellation);
    toast(on ? "Noise cancellation on" : "Noise cancellation off", { id: "nc" });
  }

  async function pickOutput(id: string) {
    setOutputMenu(false);
    const el = audioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    try {
      await el?.setSinkId?.(id);
      setOutputId(id);
    } catch {
      toast.error("Couldn't switch audio output.");
    }
  }

  const statusLine =
    status === "ringing"
      ? direction === "incoming"
        ? `Incoming ${kindLabel}`
        : micReady
          ? "Calling…"
          : "Requesting microphone…"
      : status === "active"
        ? phase === "reconnecting"
          ? "Reconnecting…"
          : phase === "connecting"
            ? "Connecting…"
            : formatDuration(seconds)
        : status === "declined"
          ? "Declined"
          : "Call ended";

  /* --------------------------- minimized pill --------------------------- */
  if (minimized) {
    return (
      <>
        {remoteAudio}
        <button
          type="button"
          onClick={restore}
          data-testid="call-pip"
          className="fixed bottom-24 right-4 z-[200] flex items-center gap-2.5 overflow-hidden rounded-2xl border border-white/10 bg-bg2/90 p-1.5 pr-3.5 shadow-[0_16px_40px_rgba(0,0,0,0.55)] backdrop-blur-xl sm:bottom-6"
        >
          {showVideo ? (
            <StreamVideo stream={remoteStream} className="h-16 w-12 rounded-xl" />
          ) : (
            <Avatar uid={peer.uid} photoURL={peer.photoURL} displayName={peer.displayName} size={36} storyInteraction="none" />
          )}
          <span className="flex flex-col items-start">
            <span className="max-w-[9rem] truncate font-noto text-xs font-semibold text-text">{peer.displayName}</span>
            <span className={cn("font-noto text-[11px] tabular-nums", phase === "reconnecting" ? "text-amber-400" : "text-emerald-400")}>{statusLine}</span>
          </span>
          {muted && <MicOff className="h-3.5 w-3.5 text-red-400" />}
          <Maximize2 className="h-3.5 w-3.5 text-muted" />
        </button>
      </>
    );
  }

  const mainVideo = swapped ? localVideo : showVideo ? remoteStream : localVideo;
  const pipVideo = swapped ? (showVideo ? remoteStream : null) : showVideo ? localVideo : null;
  const mainIsLocal = mainVideo === localVideo;
  const incoming = status === "ringing" && direction === "incoming";

  /* --------------------------- full screen --------------------------- */
  return (
    <div
      data-testid="call-screen"
      data-call-kind={kind}
      className="fixed inset-0 z-[200] flex select-none flex-col overflow-hidden bg-[#0b0906] text-ivory"
      onClick={pokeControls}
      style={{ paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      {remoteAudio}

      {/* Backdrop: video when there is any, else the person's photo blurred into an aurora. */}
      {videoLayout && mainVideo ? (
        <StreamVideo
          stream={mainVideo}
          mirrored={mainIsLocal && call.facingMode === "user"}
          // A phone's portrait video fills a phone; on a wide screen it's shown whole.
          className={cn("absolute inset-0 h-full w-full", !mainIsLocal && "sm:object-contain")}
        />
      ) : (
        <div className="absolute inset-0">
          {peer.photoURL ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={peer.photoURL} alt="" referrerPolicy="no-referrer" className="h-full w-full scale-125 object-cover opacity-45 blur-3xl" />
          ) : null}
          <div className="absolute inset-0 bg-[radial-gradient(120%_70%_at_50%_0%,rgba(196,98,45,0.38),transparent_60%),radial-gradient(90%_60%_at_80%_100%,rgba(212,168,67,0.22),transparent_60%)]" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/20 to-black/70" />
        </div>
      )}
      {videoLayout && <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-black/60 to-transparent" />}
      {videoLayout && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/70 to-transparent" />}

      {/* Header */}
      <header
        className={cn(
          "relative z-10 flex items-start justify-between gap-3 px-4 pt-3 transition-opacity duration-300",
          !controlsVisible && "pointer-events-none opacity-0"
        )}
      >
        {status === "active" ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              minimize();
            }}
            aria-label="Minimize call"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/12 backdrop-blur-md hover:bg-white/20"
          >
            <Minimize2 className="h-5 w-5" />
          </button>
        ) : (
          <span className="h-10 w-10" />
        )}
        {videoLayout && (
          <div className="min-w-0 flex-1 text-center">
            <p className="truncate font-cinzel text-lg">{peer.displayName}</p>
            <p className="flex items-center justify-center gap-2 font-noto text-xs text-ivory/80 tabular-nums">
              {status === "active" && phase === "connected" && <QualityBars quality={quality} />}
              <span data-testid="call-status">{statusLine}</span>
            </p>
          </div>
        )}
        <span className="flex h-10 items-center gap-1 rounded-full bg-white/10 px-3 font-noto text-[11px] text-ivory/80 backdrop-blur-md">
          <Lock className="h-3 w-3" /> Encrypted
        </span>
      </header>

      {/* Your camera, in the corner (tap to swap). */}
      {videoLayout && pipVideo && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSwapped((s) => !s);
          }}
          aria-label="Swap videos"
          data-testid="call-self-view"
          className="absolute right-4 top-20 z-20 h-40 w-28 overflow-hidden rounded-2xl border border-white/20 shadow-2xl sm:h-48 sm:w-36"
        >
          <StreamVideo stream={pipVideo} mirrored={pipVideo === localVideo && call.facingMode === "user"} className="h-full w-full" />
        </button>
      )}

      {/* Voice layout: the person, their voice lighting up the rings. */}
      {!videoLayout && (
        <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-5 px-6">
          <p className="font-noto text-[11px] uppercase tracking-[0.28em] text-ivory/60">ÍléOtaku {kindLabel}</p>
          <div
            ref={ringRef}
            className="relative flex items-center justify-center"
            style={{ ["--voice" as string]: 0 }}
            data-testid="call-avatar"
          >
            {status === "ringing" ? (
              <>
                <span className="absolute h-44 w-44 animate-ping rounded-full bg-clay/25" style={{ animationDuration: "1.8s" }} />
                <span className="absolute h-56 w-56 animate-ping rounded-full bg-clay/10" style={{ animationDuration: "2.4s" }} />
              </>
            ) : (
              <>
                <span
                  className="absolute h-40 w-40 rounded-full bg-gold/20 transition-transform duration-75"
                  style={{ transform: "scale(calc(1 + var(--voice) * 0.45))", opacity: "calc(0.35 + var(--voice))" }}
                />
                <span
                  className="absolute h-40 w-40 rounded-full border border-gold/40 transition-transform duration-100"
                  style={{ transform: "scale(calc(1.15 + var(--voice) * 0.8))", opacity: "calc(0.15 + var(--voice) * 0.8)" }}
                />
              </>
            )}
            <div className="relative rounded-full ring-4 ring-white/10">
              <Avatar uid={peer.uid} photoURL={peer.photoURL} displayName={peer.displayName} size={128} storyInteraction="none" />
            </div>
          </div>
          <div className="text-center">
            <p className="font-cinzel text-3xl">{peer.displayName}</p>
            <p
              className={cn("mt-1.5 flex items-center justify-center gap-2 font-noto text-sm tabular-nums", phase === "reconnecting" ? "text-amber-300" : "text-ivory/75")}
              data-testid="call-status"
            >
              {status === "active" && phase === "connected" && <QualityBars quality={quality} />}
              {requestingMic ? "Requesting microphone…" : statusLine}
            </p>
          </div>
        </div>
      )}
      {videoLayout && <div className="flex-1" />}

      {/* What's going on with the other side. */}
      <div className={cn("relative z-10 flex flex-col items-center gap-2 px-6 pb-4 transition-opacity", !controlsVisible && "opacity-0")}>
        {status === "active" && remoteState.muted && (
          <span className="rounded-full bg-black/45 px-3 py-1 font-noto text-xs backdrop-blur-md" data-testid="peer-muted">
            {peer.displayName.split(" ")[0]} is muted
          </span>
        )}
        {status === "active" && phase === "connected" && quality === "poor" && (
          <span className="rounded-full bg-red-500/25 px-3 py-1 font-noto text-xs text-red-100 backdrop-blur-md">Poor connection</span>
        )}
      </div>

      {/* Controls */}
      <div
        className={cn(
          "relative z-10 px-4 pb-8 transition-all duration-300",
          !controlsVisible && "pointer-events-none translate-y-6 opacity-0"
        )}
      >
        {incoming ? (
          <div className="mx-auto flex max-w-sm items-end justify-around">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={handleDecline}
                disabled={requestingMic}
                aria-label="Decline"
                className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-red-500 shadow-[0_10px_30px_rgba(239,68,68,0.5)] transition-transform active:scale-90 disabled:opacity-50"
              >
                <PhoneOff className="h-7 w-7" />
              </button>
              <span className="font-noto text-xs text-ivory/80">Decline</span>
            </div>
            {isVideoCall && (
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAccept(false)}
                  disabled={requestingMic}
                  aria-label="Answer with voice only"
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15 backdrop-blur-md transition-transform active:scale-90 disabled:opacity-50"
                >
                  <Phone className="h-6 w-6" />
                </button>
                <span className="font-noto text-xs text-ivory/80">Voice only</span>
              </div>
            )}
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => handleAccept(isVideoCall)}
                disabled={requestingMic}
                aria-label="Accept"
                className="flex h-[72px] w-[72px] animate-[pulse_1.6s_ease-in-out_infinite] items-center justify-center rounded-full bg-emerald-500 shadow-[0_10px_30px_rgba(16,185,129,0.5)] transition-transform active:scale-90 disabled:animate-none disabled:opacity-50"
              >
                {isVideoCall ? <Video className="h-7 w-7" /> : <Phone className="h-7 w-7" />}
              </button>
              <span className="font-noto text-xs text-ivory/80">Accept</span>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-md items-start justify-center gap-1 rounded-[28px] border border-white/10 bg-black/35 px-2 py-3 backdrop-blur-xl sm:gap-3">
            <ControlButton label={localVideo ? "Camera off" : "Camera"} active={!!localVideo} pressed={!!localVideo} onClick={toggleCamera} testId="call-camera">
              {localVideo ? <Video className="h-6 w-6" /> : <VideoOff className="h-6 w-6" />}
            </ControlButton>
            {localVideo && (
              <ControlButton label="Flip" onClick={() => void call.flipCamera()} testId="call-flip">
                <SwitchCamera className="h-6 w-6" />
              </ControlButton>
            )}
            <ControlButton label={muted ? "Unmute" : "Mute"} active={muted} pressed={muted} onClick={() => setMuted(call.toggleMute())} testId="call-mute">
              {muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
            </ControlButton>
            {call.noiseCancellationAvailable && (
              <ControlButton label="Noise cancel" active={noiseCancellation} pressed={noiseCancellation} onClick={toggleNoise} testId="call-noise">
                {noiseCancellation ? <AudioLines className="h-6 w-6" /> : <AudioLinesOff className="h-6 w-6" />}
              </ControlButton>
            )}
            {outputs.length > 1 && (
              <div className="relative">
                <ControlButton label="Audio" onClick={() => setOutputMenu((o) => !o)} testId="call-output">
                  <Volume2 className="h-6 w-6" />
                </ControlButton>
                {outputMenu && (
                  <div className="absolute bottom-full left-1/2 mb-3 w-60 -translate-x-1/2 overflow-hidden rounded-2xl border border-white/10 bg-bg2/95 p-1 shadow-2xl backdrop-blur-xl">
                    {outputs.map((o) => (
                      <button
                        key={o.deviceId}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void pickOutput(o.deviceId);
                        }}
                        className={cn("block w-full truncate rounded-xl px-3 py-2 text-left font-noto text-sm hover:bg-white/10", (outputId || "default") === o.deviceId && "text-gold2")}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <ControlButton label={status === "ringing" ? "Cancel" : "End"} danger onClick={handleEnd} testId="call-end">
              <PhoneOff className="h-6 w-6" />
            </ControlButton>
          </div>
        )}
      </div>
    </div>
  );
}

"use client";

/**
 * One player for every voice note in the app (DM threads, feed comments). Like WhatsApp and
 * Telegram: starting one stops the other, speed (1×/1.5×/2×) is one setting for all of them, and when
 * a note finishes the next voice note further down the same thread plays by itself.
 *
 * Bubbles read state through `useVoicePlayer(selector)`, so only the bubble that's playing re-renders
 * as the playhead moves. The "next" note is found in the DOM: every bubble renders an element with
 * `data-voice-id`, `data-voice-url` and `data-voice-duration`, inside a `data-voice-scope` container.
 */
import { create } from "zustand";

export const VOICE_RATES = [1, 1.5, 2] as const;
export type VoiceRate = (typeof VOICE_RATES)[number];
const RATE_KEY = "ileotaku-voice-rate";
const PLAYED_KEY = "ileotaku-voice-played";
const PLAYED_MAX = 600;

export interface VoiceTrack {
  id: string;
  url: string;
  /** Seconds, as measured when recorded (MediaRecorder files often report Infinity). */
  duration: number;
  /** Shown in the now-playing bar, e.g. the sender's name. */
  label?: string;
}

interface VoicePlayerState {
  current: VoiceTrack | null;
  playing: boolean;
  loading: boolean;
  /** Seconds into `current`. */
  position: number;
  rate: VoiceRate;
  played: Set<string>;
}

function loadRate(): VoiceRate {
  try {
    const v = Number(window.localStorage.getItem(RATE_KEY));
    return (VOICE_RATES as readonly number[]).includes(v) ? (v as VoiceRate) : 1;
  } catch {
    return 1;
  }
}

function loadPlayed(): Set<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(PLAYED_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

export const useVoicePlayer = create<VoicePlayerState>(() => ({
  current: null,
  playing: false,
  loading: false,
  position: 0,
  rate: 1,
  played: new Set(),
}));

let audio: HTMLAudioElement | null = null;
let raf = 0;
let hydrated = false;

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  useVoicePlayer.setState({ rate: loadRate(), played: loadPlayed() });
}

function totalOf(track: VoiceTrack | null): number {
  if (!track) return 0;
  const d = audio?.duration;
  return track.duration > 0 ? track.duration : Number.isFinite(d) && d ? d : 0;
}

function tick() {
  const { current } = useVoicePlayer.getState();
  if (audio && current) {
    const total = totalOf(current);
    useVoicePlayer.setState({ position: total ? Math.min(audio.currentTime, total) : audio.currentTime });
  }
  raf = requestAnimationFrame(tick);
}

function stopTicking() {
  cancelAnimationFrame(raf);
  raf = 0;
}

function markPlayed(id: string) {
  const played = new Set(useVoicePlayer.getState().played);
  if (played.has(id)) return;
  played.add(id);
  const list = [...played].slice(-PLAYED_MAX);
  try {
    window.localStorage.setItem(PLAYED_KEY, JSON.stringify(list));
  } catch {
    // Storage full or private mode.
  }
  useVoicePlayer.setState({ played: new Set(list) });
}

/** The voice note after `id` in the same thread, if any. */
function nextInThread(id: string): VoiceTrack | null {
  const el = document.querySelector<HTMLElement>(`[data-voice-id="${CSS.escape(id)}"]`);
  const scope = el?.closest("[data-voice-scope]");
  if (!el || !scope) return null;
  const all = [...scope.querySelectorAll<HTMLElement>("[data-voice-id]")];
  const next = all[all.indexOf(el) + 1];
  if (!next?.dataset.voiceUrl) return null;
  return {
    id: next.dataset.voiceId!,
    url: next.dataset.voiceUrl,
    duration: Number(next.dataset.voiceDuration) || 0,
    label: next.dataset.voiceLabel,
  };
}

function ensureAudio(): HTMLAudioElement {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = "auto";
  audio.addEventListener("playing", () => useVoicePlayer.setState({ playing: true, loading: false }));
  audio.addEventListener("waiting", () => useVoicePlayer.setState({ loading: true }));
  audio.addEventListener("pause", () => {
    stopTicking();
    useVoicePlayer.setState({ playing: false });
  });
  audio.addEventListener("error", () => {
    stopTicking();
    useVoicePlayer.setState({ playing: false, loading: false });
  });
  audio.addEventListener("ended", () => {
    stopTicking();
    const finished = useVoicePlayer.getState().current;
    const next = finished ? nextInThread(finished.id) : null;
    if (next) {
      void playVoice(next);
    } else {
      useVoicePlayer.setState({ current: null, playing: false, position: 0 });
    }
  });
  return audio;
}

/** Plays `track` from where it was (or the start), stopping anything else. */
export async function playVoice(track: VoiceTrack, from?: number): Promise<void> {
  hydrate();
  const el = ensureAudio();
  const state = useVoicePlayer.getState();
  const same = state.current?.id === track.id;
  if (!same) {
    el.src = track.url;
    useVoicePlayer.setState({ current: track, position: from ?? 0, loading: true });
  }
  if (from !== undefined) el.currentTime = from;
  el.playbackRate = state.rate;
  el.preservesPitch = true;
  markPlayed(track.id);
  try {
    await el.play();
    stopTicking();
    raf = requestAnimationFrame(tick);
  } catch {
    useVoicePlayer.setState({ playing: false, loading: false });
  }
}

export function pauseVoice(): void {
  audio?.pause();
}

/** Tap on a bubble's play button. */
export function toggleVoice(track: VoiceTrack): void {
  const { current, playing } = useVoicePlayer.getState();
  if (current?.id === track.id && playing) pauseVoice();
  else void playVoice(track);
}

/** Jumps within `track` (starting it if it isn't the current one). */
export function seekVoice(track: VoiceTrack, seconds: number): void {
  const { current, playing } = useVoicePlayer.getState();
  const clamped = Math.max(0, Math.min(seconds, track.duration || seconds));
  if (current?.id !== track.id) {
    void playVoice(track, clamped);
    return;
  }
  if (audio) audio.currentTime = clamped;
  useVoicePlayer.setState({ position: clamped });
  if (!playing) void playVoice(track, clamped);
}

export function cycleVoiceRate(): void {
  hydrate();
  const { rate } = useVoicePlayer.getState();
  const next = VOICE_RATES[(VOICE_RATES.indexOf(rate) + 1) % VOICE_RATES.length];
  if (audio) audio.playbackRate = next;
  try {
    window.localStorage.setItem(RATE_KEY, String(next));
  } catch {
    // Not persisted.
  }
  useVoicePlayer.setState({ rate: next });
}

/** Stops and forgets the current note (leaving a conversation). */
export function stopVoice(): void {
  stopTicking();
  if (audio) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }
  useVoicePlayer.setState({ current: null, playing: false, loading: false, position: 0 });
}

/** Whether this device has played the note before (drives the "unplayed" dot). */
export function useVoicePlayed(id: string): boolean {
  return useVoicePlayer((s) => s.played.has(id));
}

hydrate();

# Messages: voice engine, calls and the chat experience

## Voice engine (`lib/voiceEngine.ts`)

Every microphone (1:1 calls, group calls, voice notes) goes through the same on-device chain:

high-pass filter (80 Hz) → presence EQ → **GTCRN noise cancellation** → compressor → make-up gain → limiter.

- **GTCRN** is a small neural speech enhancer (MIT licence, from `@sapphi-red/web-noise-suppressor`). It runs in an AudioWorklet through WebAssembly and adds about 32 ms of delay. Audio never leaves the device.
- How much it helps, measured locally:
  - Test clip: synthetic speech with train noise and pink noise underneath.
  - Between words, GTCRN removed about 25 dB of noise. RNNoise managed about 19 dB.
  - Speech clarity (SI-SDR) improved by about 7.5 dB. RNNoise made it worse.
  - In a real two-browser call, the noise floor the other person heard was about -63 dB with noise cancellation on and -18 dB with it off.
- The model files are copied from `node_modules` into `public/audio-engine/<version>/` by `scripts/copy-audio-engine.cjs`. That script runs automatically before `npm run dev` and `npm run build`, and the folder is git-ignored. If you upgrade the package, update `ENGINE_VERSION` in `lib/voiceEngine.ts`; the build fails until the two versions match.
- While GTCRN runs, the browser's own noise suppression is turned off so the audio isn't processed twice. If GTCRN isn't running, the browser's suppression stays on.
- **Fallbacks.** A call or voice note must never lose audio because of an enhancement:
  - No AudioWorklet or WebAssembly, the model can't load, or the audio context won't start: the raw microphone is used.
  - The audio clock stalls: the call switches to the raw microphone.
  - The model crashes: the chain carries on without noise cancellation.
  - Voice notes also record the raw microphone in the background, and that copy is used if the processed one stalled.
- **Preference.** One setting, "Noise cancellation", stored on the device. It's on by default and can be toggled during 1:1 and group calls.
- **iOS.** iOS only starts audio processing inside a tap. `primeVoiceEngine()` is called synchronously at the start of every call, answer and record handler.

## 1:1 calls (`lib/webrtc.ts`, `components/messages/CallUI.tsx`)

- **Voice and video.** Every call sets up an audio track, a video channel and a small control channel up front, so the camera can be turned on mid-call without renegotiating. The control channel carries camera on/off and mute state to the other side.
- **Reconnects.** If the network drops (Wi-Fi to mobile data, say), the caller restarts ICE. It writes `restartOffer` with an increasing `n`, the callee answers with `restartAnswer`, and this repeats every 8 seconds until the call reconnects. The UI shows "Reconnecting…" meanwhile.
- **Quality.** Round-trip time, packet loss and jitter are sampled every 2 seconds. The result shows as signal bars, plus a "Poor connection" hint (see `gradeQuality`).
- **Busy.** A call that rings while you're already on a call is answered with status `busy`. Rings older than 60 seconds are ignored.
- **Call screen.**
  - Voice: the avatar's rings move with the other person's voice.
  - Video: the other person fills the screen and your own camera sits in the corner (tap it to swap). Controls hide after 4 seconds.
  - Controls: camera, flip camera, mute, noise cancellation, audio output (where the browser allows choosing one) and end.
  - The call minimizes to a floating pill. The screen stays awake during calls. On desktop, M mutes and Esc minimizes.
- **Rules (`calls/{callId}`).**
  - Create: only as the caller, ringing someone else, as `voice` or `video`, and never someone in either person's block list.
  - Update: the caller, the callee, the offer and the call type never change.
  - Only the callee answers, declines or reports busy. Only the caller writes `restartOffer`.
  - A finished call can only have its end time and duration written.

## Voice notes

- Recording:
  - Recorded at 64 kbps Opus, so a 10-minute note stays under 5 MB.
  - Recording can be paused and resumed.
  - The recording bar shows "Noise cancelled" while the engine is cleaning the note.
- Playback goes through one app-wide player (`lib/voicePlayback.ts`):
  - Only one note plays at a time.
  - Speed is 1×, 1.5× or 2×, one setting for all notes.
  - Drag along the waveform to scrub.
  - The next voice note in the thread plays automatically.
  - A now-playing bar sits at the top of the thread.
  - Notes from others that you haven't played yet show a gold dot.

## Chat

- **Thread.**
  - Messages from one person within 3 minutes are grouped: tight spacing, one avatar, joined corners.
  - Time and ticks sit inside the bubble; on photos they float over the picture.
  - Date pills stick to the top while you scroll.
- **Gestures.**
  - Swipe a message right to reply.
  - Double-tap a message to react ❤️.
  - Long-press opens a focused menu (a bottom sheet on phones). Lifting the finger doesn't trigger a menu item.
- **Scrolling.**
  - Opening a chat lands on an "N unread messages" divider.
  - New messages don't pull you down while you're reading older ones; the jump-to-latest button counts them instead.
- **Pinned messages.** Up to 3, shown in a banner that cycles through them. Anyone can pin in a 1:1; only admins can pin in a group (enforced in the rules).
- **Chat list.**
  - Swipe a chat left (phones) or hover over it (desktop) to pin, archive or delete it.
  - Up to 5 pinned chats, kept at the top.
  - Unsent text shows as "Draft:" and survives a reload.
  - Muted chats get a grey badge.

## Testing

- `node scripts/test-call-engine.cjs`: Opus tuning and quality grading.
- `scripts/test-firestore-rules.cjs`: calls, pinned chats and pinned messages.
- The media path was checked in Chromium with two signed-in pages calling each other, using a fake camera and a noisy speech file as the microphone (see `docs/local-development.md` for running against the emulators).

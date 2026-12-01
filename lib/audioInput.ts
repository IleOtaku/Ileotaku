/**
 * Pick the user's connected headset / USB microphone when the browser exposes it.
 * Device labels are privacy-gated until microphone permission is granted. Never
 * assume every device labelled "microphone" is external (laptops have those too).
 * Browser noise suppression is a capture preference, not a server-side transform.
 * Its actual effect depends on the user's OS, mic hardware, and browser. When the
 * voice engine's own noise cancellation runs, it replaces this (lib/voiceEngine.ts).
 */
export type AudioInputDevice = Pick<MediaDeviceInfo, "kind" | "label" | "deviceId">;

export const VOICE_NOTE_AUDIO: MediaTrackConstraints = {
  echoCancellation: false,
  // Prefer the browser's native realtime denoiser, not a homegrown noise
  // gate that cuts quiet syllables and adds recording delay.
  noiseSuppression: true,
  autoGainControl: false,
  channelCount: { ideal: 1 },
};

export const CALL_AUDIO: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
  channelCount: { ideal: 1 },
};

function externalScore(label: string): number {
  const name = label.toLowerCase();
  // Windows headset jacks often identify as "Headset Microphone (Realtek Audio)".
  // The Realtek driver name does NOT make that headset an internal laptop mic.
  if (/\b(built[ -]?in|internal|integrated|microphone array|macbook|facetime|laptop|webcam)\b/.test(name)) return -1;
  // Wired/USB inputs retain more vocal bandwidth than Bluetooth hands-free
  // profiles when both are available.
  if (/\b(usb|external|wired|rode|shure|blue yeti|elgato|hyperx|steelseries)\b/.test(name)) return 6;
  if (/\b(airpods?|earbuds?|earphones?|headsets?|headphones?|hands[ -]?free|jabra|plantronics|poly voyager|beats|bose|bluetooth|wireless|logitech|razer)\b/.test(name)) return 4;
  return -1;
}

export function preferredExternalMicrophone(devices: readonly AudioInputDevice[]): AudioInputDevice | null {
  return devices
    .filter(d => d.kind === "audioinput" && !!d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications")
    .map(d => ({ device: d, score: externalScore(d.label) }))
    .filter(d => d.score > 0)
    .sort((a, b) => b.score - a.score)[0]?.device ?? null;
}

export async function availableMicrophones(): Promise<MediaDeviceInfo[]> {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput");
  } catch {
    return [];
  }
}

export function trackDeviceId(stream: MediaStream | null): string | undefined {
  return stream?.getAudioTracks()[0]?.getSettings().deviceId;
}

function stopStream(stream: MediaStream) {
  stream.getTracks().forEach(track => track.stop());
}

/**
 * Ask directly for a visible external mic. Before permission is granted labels
 * may be hidden: open the browser's default, enumerate again, then upgrade if
 * a headset becomes discoverable. Always keep a working fallback stream.
 */
export async function acquirePreferredMicrophone(mode: "voice" | "call", overrides: MediaTrackConstraints = {}): Promise<MediaStream> {
  // `overrides` lets the voice engine (lib/voiceEngine.ts) switch the browser's own noise
  // suppression off while its stronger one is running.
  const constraints = { ...(mode === "voice" ? VOICE_NOTE_AUDIO : CALL_AUDIO), ...overrides };
  const devices = await availableMicrophones();
  const preferred = preferredExternalMicrophone(devices);
  const get = (deviceId?: string) => navigator.mediaDevices.getUserMedia({
    audio: deviceId ? { ...constraints, deviceId: { exact: deviceId } } : constraints,
    video: false,
  });

  let stream: MediaStream;
  if (preferred) {
    try {
      stream = await get(preferred.deviceId);
    } catch (error) {
      // A plugged-in headset may be busy or removed. Fall back to OS default,
      // but never suppress a permission denial without letting the browser retry.
      console.warn("[audio] Preferred microphone unavailable; trying system default.", error);
      stream = await get();
    }
  } else {
    stream = await get();
  }

  if (!preferred) {
    const afterGrant = preferredExternalMicrophone(await availableMicrophones());
    if (afterGrant && trackDeviceId(stream) !== afterGrant.deviceId) {
      try {
        const upgraded = await get(afterGrant.deviceId);
        stopStream(stream);
        stream = upgraded;
      } catch {
        // Original stream remains usable, including on Safari or Bluetooth handoffs.
      }
    }
  }
  const track = stream.getAudioTracks()[0];
  if (track) track.contentHint = "speech";
  return stream;
}

/** Respond to headset insertion/removal while calls are open. */
export function onMicrophoneDevicesChanged(callback: () => void): () => void {
  const media = navigator.mediaDevices;
  if (!media?.addEventListener) return () => {};
  media.addEventListener("devicechange", callback);
  return () => media.removeEventListener("devicechange", callback);
}

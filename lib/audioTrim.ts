/** Browser-side audio export. Decodes only a user-selected local file, keeps the
 * specified section, downmixes to mono 22.05 kHz and exports a small PCM WAV.
 * No remote service, API keys or copyrighted audio access is involved. */
export async function trimLocalAudio(file: File, startSeconds: number, endSeconds: number): Promise<File> {
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) ||
      startSeconds < 0 || endSeconds <= startSeconds || endSeconds - startSeconds > 60) {
    throw new Error("Choose a sound clip between 1 and 60 seconds.");
  }
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    if (endSeconds > decoded.duration + 0.05)
      throw new Error("Your trim extends beyond the audio file.");
    const rate = 22050;
    const length = Math.round((endSeconds - startSeconds) * rate);
    const offline = new OfflineAudioContext(1, Math.max(1, length), rate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0, startSeconds, endSeconds - startSeconds);
    const rendered = await offline.startRendering();
    const samples = rendered.getChannelData(0);
    const bytes = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(bytes);
    const write = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    write(0, "RIFF");
    view.setUint32(4, bytes.byteLength - 8, true);
    write(8, "WAVE");
    write(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    write(36, "data");
    view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const sample = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(44 + i * 2, sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767), true);
    }
    return new File([bytes], file.name.replace(/\.[^.]+$/, "") + "-trimmed.wav", { type: "audio/wav" });
  } finally {
    await context.close();
  }
}

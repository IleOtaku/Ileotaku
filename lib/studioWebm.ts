/** Read EBML headers only; encoded clusters must remain byte-for-byte intact. */
export function firstWebmClusterOffset(bytes: Uint8Array): number {
  function element(offset: number) {
    function vint(start: number, keepMarker: boolean) {
      const first = bytes[start];
      if (!first) throw new Error("Invalid WebM header.");
      let mask = 128,
        width = 1;
      while (!(first & mask)) {
        mask >>= 1;
        width++;
      }
      if (width > 8 || start + width > bytes.length)
        throw new Error("Incomplete WebM header.");
      let value = keepMarker ? first : first & (mask - 1);
      let unknown = !keepMarker && value === mask - 1;
      for (let i = 1; i < width; i++) {
        value = value * 256 + bytes[start + i];
        unknown = unknown && bytes[start + i] === 255;
      }
      if (!unknown && !Number.isSafeInteger(value))
        throw new Error("WebM header is too large.");
      return { width, value, unknown };
    }
    const id = vint(offset, true),
      size = vint(offset + id.width, false);
    return {
      id: id.value,
      size: size.unknown ? null : size.value,
      data: offset + id.width + size.width,
    };
  }
  let offset = 0;
  while (offset < bytes.length) {
    const root = element(offset);
    if (root.id === 0x18538067) {
      offset = root.data;
      while (offset < bytes.length) {
        const child = element(offset);
        if (child.id === 0x1f43b675) return offset;
        if (child.size === null)
          throw new Error("Unexpected streaming WebM header element.");
        offset = child.data + child.size;
      }
      break;
    }
    if (root.size === null) break;
    offset = root.data + root.size;
  }
  throw new Error(
    "Couldn't finalize this video header. Please retry your export.",
  );
}

/** The generic fixer must see ONLY the header, never nested unknown-size clusters. */
export async function finalizeStudioWebm(
  blob: Blob,
  durationMs: number,
): Promise<Blob> {
  const prefix = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  const clusterOffset = firstWebmClusterOffset(prefix);
  const { fixWebmDuration } = await import("@fix-webm-duration/fix");
  const header = await fixWebmDuration(
    blob.slice(0, clusterOffset, "video/webm"),
    durationMs,
    { logger: false },
  );
  return new Blob([header, blob.slice(clusterOffset)], { type: "video/webm" });
}

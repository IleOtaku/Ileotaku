/**
 * Download-time watermarking only. Uploaded videos and private DM media stay untouched.
 * Cloudinary performs MP4 transcoding and burns the watermark into video frames; CSS
 * overlays are never used as a substitute (they vanish in the downloaded file).
 */

/** Saves a verified video blob, releasing the temporary object URL after download starts. */
function saveBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
}

/** Direct downloads remain available for DM media and for authors who opt out of watermarking. */
export async function downloadMediaDirect(url: string, filename: string): Promise<void> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    saveBlob(await response.blob(), filename);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/**
 * The brand icon is already shipped as public/icon.png. Referencing the live app's image
 * lets Cloudinary fetch the CURRENT icon without adding a second upload or requiring a
 * Cloudinary API secret. Set NEXT_PUBLIC_APP_URL to the publicly reachable app domain;
 * local development deliberately falls back to the public Vercel host.
 */
const BRAND_ORIGIN = (process.env.NEXT_PUBLIC_APP_URL ?? "https://ileotaku.vercel.app").replace(/\/$/, "");
const BRAND_ICON_URL = `${BRAND_ORIGIN}/icon.png`;
const BRAND_NAME = "ÍLÉOTAKU";
const WATERMARK_STEP_SECONDS = 5;
const MAX_TIMED_STEPS = 24;

/** Cloudinary requires base64 (not percent-encoding) for remote image layer URLs. */
function encodeRemoteImageUrl(url: string): string {
  // Cloudinary l_fetch accepts URL-SAFE base64, not raw btoa with slashes,
  // plus signs and padding that can corrupt the transformation URL.
  if (typeof btoa === "function") return btoa(url).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  // In environments without btoa the watermark cannot be constructed safely.
  throw new Error("The browser cannot encode the ÍléOtaku watermark.");
}

function watermarkSegments(duration?: number): Array<{ start: number; end?: number; right: boolean }> {
  // Clip metadata is normally present. When absent, alternate twice then leave the
  // watermark visible instead of letting it disappear after the final timed segment.
  const steps = Number.isFinite(duration) && (duration ?? 0) > 0
    ? Math.min(MAX_TIMED_STEPS, Math.max(1, Math.ceil(duration! / WATERMARK_STEP_SECONDS)))
    : 3;
  return Array.from({ length: steps }, (_, index) => ({
    start: index * WATERMARK_STEP_SECONDS,
    end: index < steps - 1 ? (index + 1) * WATERMARK_STEP_SECONDS : undefined,
    right: index % 2 === 1,
  }));
}

/**
 * Builds a branded MP4 rendition with the real ÍléOtaku eye ICON stacked above
 * the white ÍLÉOTAKU wordmark, switching bottom corners every five seconds.
 * Each timing slice has TWO layers: a remote PNG and a text layer. Both use the
 * same start/end window, so they move together rather than splitting apart.
 *
 * Cloudinary video layer syntax: l_fetch:<base64>/.../fl_layer_apply,g_...,so_,eo_
 * Cloudinary processes these transformations at delivery time, not in the browser.
 */
/** "@handle" for the watermark's third line, or null when there's no usable handle. */
function handleLine(handle?: string): string | null {
  const clean = (handle ?? "").replace(/^@/, "").replace(/[^A-Za-z0-9_.]/g, "").slice(0, 30);
  return clean ? `@${clean}` : null;
}

/** Cloudinary text layers need commas and slashes escaped twice. */
function cloudinaryText(text: string): string {
  return encodeURIComponent(text).replace(/%2C/g, "%252C").replace(/%2F/g, "%252F");
}

export function getWatermarkedVideoUrl(cloudinaryUrl: string, duration?: number, handle?: string): string {
  let url: URL;
  try { url = new URL(cloudinaryUrl); }
  catch { return cloudinaryUrl; }
  if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com" ||
    !url.pathname.includes("/video/upload/")) return cloudinaryUrl;

  const image = `l_fetch:${encodeRemoteImageUrl(BRAND_ICON_URL)}`;
  const title = `l_text:Arial_18_bold:${encodeURIComponent(BRAND_NAME)}`;
  const at = handleLine(handle);
  const handleLayer = at ? `l_text:Arial_15_bold:${cloudinaryText(at)}` : null;
  // Stacked like TikTok's: logo, name, then the creator's @handle underneath.
  const iconY = at ? 70 : 53;
  const nameY = at ? 36 : 18;
  const layers = ["f_mp4"];
  for (const { start, end, right } of watermarkSegments(duration)) {
    const gravity = right ? "g_south_east" : "g_south_west";
    const timing = [
      ...(start > 0 ? [`so_${start}`] : []),
      ...(end !== undefined ? [`eo_${end}`] : []),
    ].join(",");
    const placement = (x: number, y: number) =>
      [`fl_layer_apply`, gravity, `x_${x}`, `y_${y}`, ...(timing ? [timing] : [])].join(",");
    layers.push(
      image,
      "c_scale,w_54,o_82",
      placement(46, iconY),
      title,
      "co_rgb:ffffff,o_90",
      placement(20, nameY),
    );
    if (handleLayer) layers.push(handleLayer, "co_rgb:ffffff,o_85", placement(20, 16));
  }
  url.pathname = url.pathname.replace("/video/upload/", `/video/upload/${layers.join("/")}/`);
  // The download extension and actual encoded format must both be MP4.
  url.pathname = url.pathname.replace(/\.(webm|mov|m4v|avi|mkv)$/i, ".mp4");
  return url.toString();
}

/** Never hand an unbranded copy to the browser if the branded export fails. */
export async function downloadWatermarkedVideo(videoUrl: string, filename: string, duration?: number, sound?: import("./browserWatermarkExport").ExportSoundtrack, handle?: string): Promise<void> {
  const { exportVideoInBrowser } = await import("./browserWatermarkExport");
  // Cloudinary overlays do not mix separate feed sounds. Use the local
  // encoder for soundtrack posts so the download matches what viewers hear.
  if (sound?.url) return exportVideoInBrowser(videoUrl, filename, sound, handle);
  try {
  const watermarked = getWatermarkedVideoUrl(videoUrl, duration, handle);
  if (watermarked === videoUrl) throw new Error("This source cannot be watermarked by Cloudinary.");
  const response = await fetch(watermarked, { signal: AbortSignal.timeout(35000) });
  if (!response.ok) throw new Error(`Couldn't render the branded video (HTTP ${response.status}).`);
  const blob = await response.blob();
  if (blob.size < 1024 || (!blob.type.includes("video") && blob.type !== "application/octet-stream")) {
    throw new Error("The branded video did not render as a playable media file.");
  }
  saveBlob(blob, `${filename}_ileotaku.mp4`);
  } catch (cloudinaryError) {
    // Branded fallback stays branded. Never silently hand out a clean original.
    console.warn("[watermark] Remote encoding unavailable; trying browser export:", cloudinaryError);
    await exportVideoInBrowser(videoUrl, filename, sound, handle);
  }
}

/**
 * A photo download with the same mark as videos: the ÍléOtaku logo, name and the creator's @handle in the
 * bottom-right corner. Returns the original URL when the photo isn't on Cloudinary.
 */
export function getWatermarkedImageUrl(cloudinaryUrl: string, handle?: string): string {
  let url: URL;
  try { url = new URL(cloudinaryUrl); }
  catch { return cloudinaryUrl; }
  if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com" || !url.pathname.includes("/image/upload/")) return cloudinaryUrl;
  const at = handleLine(handle);
  const layers = [
    "c_limit,w_1440",
    `l_fetch:${encodeRemoteImageUrl(BRAND_ICON_URL)}`, "c_scale,w_96,o_85", `fl_layer_apply,g_south_east,x_44,y_${at ? 150 : 100}`,
    `l_text:Arial_34_bold:${encodeURIComponent(BRAND_NAME)}`, "co_rgb:ffffff,o_92", `fl_layer_apply,g_south_east,x_36,y_${at ? 92 : 44}`,
    ...(at ? [`l_text:Arial_28_bold:${cloudinaryText(at)}`, "co_rgb:ffffff,o_88", "fl_layer_apply,g_south_east,x_36,y_44"] : []),
    "f_jpg,q_90",
  ];
  url.pathname = url.pathname.replace("/image/upload/", `/image/upload/${layers.join("/")}/`);
  return url.toString();
}

/** Downloads a branded photo; never falls back to the clean original when branding is on. */
export async function downloadWatermarkedImage(imageUrl: string, filename: string, handle?: string): Promise<void> {
  const branded = getWatermarkedImageUrl(imageUrl, handle);
  if (branded === imageUrl) throw new Error("This photo can't be branded.");
  const response = await fetch(branded, { signal: AbortSignal.timeout(35000) });
  if (!response.ok) throw new Error(`Couldn't render the branded photo (HTTP ${response.status}).`);
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) throw new Error("The branded photo didn't render.");
  saveBlob(blob, filename);
}

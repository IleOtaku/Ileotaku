/**
 * Stickers made from feed posts, like TikTok's "Make a sticker": a photo becomes a rounded square
 * crop, and a video becomes a short looping GIF of the moment on screen. Both are Cloudinary delivery
 * transformations of the post's own media, so nothing is re-uploaded.
 */
const UPLOAD_SEGMENT = /\/(image|video)\/upload\//;

function cloudinary(url: string): URL | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "res.cloudinary.com" && UPLOAD_SEGMENT.test(u.pathname) ? u : null;
  } catch {
    return null;
  }
}

/** A 512px rounded square sticker from a photo, or null when the photo isn't on Cloudinary. */
export function stickerFromImageUrl(url: string): string | null {
  const u = cloudinary(url);
  if (!u || !u.pathname.includes("/image/upload/")) return null;
  u.pathname = u.pathname.replace("/image/upload/", "/image/upload/c_fill,g_auto,w_512,h_512,r_48/f_png,q_auto/");
  return u.toString();
}

/** A 3-second looping GIF sticker of a video, starting at `atSeconds`, or null when it isn't on Cloudinary. */
export function gifStickerFromVideoUrl(url: string, atSeconds: number, durationSeconds?: number): string | null {
  const u = cloudinary(url);
  if (!u || !u.pathname.includes("/video/upload/")) return null;
  const length = 3;
  const max = Number.isFinite(durationSeconds) && (durationSeconds ?? 0) > length ? (durationSeconds as number) - length : 0;
  const start = Math.max(0, Math.min(Number.isFinite(atSeconds) ? atSeconds : 0, max));
  const so = Math.round(start * 10) / 10;
  const eo = Math.round((start + length) * 10) / 10;
  u.pathname = u.pathname.replace("/video/upload/", `/video/upload/so_${so},eo_${eo}/c_fill,g_auto,w_320,h_320,r_40/fps_12,e_loop/`);
  u.pathname = u.pathname.replace(/\.[a-z0-9]+$/i, ".gif");
  if (!/\.gif$/i.test(u.pathname)) u.pathname += ".gif";
  return u.toString();
}

/** A 512px rounded square still sticker of the video frame at `atSeconds`, or null when it isn't on Cloudinary. */
export function stillStickerFromVideoUrl(url: string, atSeconds: number): string | null {
  const u = cloudinary(url);
  if (!u || !u.pathname.includes("/video/upload/")) return null;
  const at = Math.max(0, Math.round((Number.isFinite(atSeconds) ? atSeconds : 0) * 10) / 10);
  u.pathname = u.pathname.replace("/video/upload/", `/video/upload/so_${at}/c_fill,g_auto,w_512,h_512,r_48/f_png,q_auto/`);
  u.pathname = u.pathname.replace(/\.[a-z0-9]+$/i, ".png");
  if (!/\.png$/i.test(u.pathname)) u.pathname += ".png";
  return u.toString();
}

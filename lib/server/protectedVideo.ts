import "server-only";
import { createHash } from "node:crypto";
import { HttpError } from "./firebaseAdmin";
import { PAID_LINK_SECONDS } from "@/lib/paidMedia";

/**
 * Protected delivery for paid videos (docs/paid-episodes.md).
 *
 * When a creator first charges for a video, its Cloudinary asset is switched from "upload" (anyone
 * with the link can watch) to "authenticated" (only signed links work), and the CDN copy of the old
 * public link is invalidated. After that, viewers who are entitled get an expiring signed link,
 * the same kind DM view-once media uses: it stops working after PAID_LINK_SECONDS.
 *
 * Switching delivery type is a rename on Cloudinary's side: no new copy, no transformation, no
 * extra storage, so it doesn't add to the media bill.
 */

export interface CloudCredentials { cloud: string; key: string; secret: string }

export function cloudCredentials(env: Record<string, string | undefined> = process.env): CloudCredentials {
  const cloud = env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const key = env.CLOUDINARY_API_KEY;
  const secret = env.CLOUDINARY_API_SECRET;
  if (!cloud || !key || !secret || !/^[a-zA-Z0-9_-]+$/.test(cloud))
    throw new HttpError(503, "Paid video delivery isn't configured yet.");
  return { cloud, key, secret };
}

const PUBLIC_ID = /^[A-Za-z0-9_/-]{1,350}$/;

/** Cloudinary's API signature: sorted key=value pairs joined with &, then the secret, SHA-1. */
export function signParams(params: Record<string, string>, secret: string): string {
  const base = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
  return createHash("sha1").update(base + secret).digest("hex");
}

type Fetch = typeof fetch;

/**
 * Makes `publicId` private. Idempotent: an asset that is already authenticated is left as it is.
 * Returns the file format, which the signed links need.
 */
export async function protectVideo(publicId: string, creds: CloudCredentials, fetcher: Fetch = fetch, now = Date.now()): Promise<{ format: string }> {
  if (!PUBLIC_ID.test(publicId)) throw new HttpError(400, "This video can't be protected.");
  const auth = "Basic " + Buffer.from(`${creds.key}:${creds.secret}`).toString("base64");
  const path = publicId.split("/").map(encodeURIComponent).join("/");
  const existing = await fetcher(`https://api.cloudinary.com/v1_1/${creds.cloud}/resources/video/authenticated/${path}`, {
    headers: { Authorization: auth }, cache: "no-store",
  });
  if (existing.ok) {
    const meta = await existing.json() as { format?: string };
    return { format: cleanFormat(meta.format) };
  }
  const params: Record<string, string> = {
    from_public_id: publicId, to_public_id: publicId, type: "upload", to_type: "authenticated",
    invalidate: "true", overwrite: "false", timestamp: String(Math.floor(now / 1000)),
  };
  const body = new URLSearchParams({ ...params, api_key: creds.key, signature: signParams(params, creds.secret) });
  const res = await fetcher(`https://api.cloudinary.com/v1_1/${creds.cloud}/video/rename`, {
    method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" }, cache: "no-store",
  });
  if (!res.ok) throw new HttpError(502, "We couldn't switch this video to paid delivery. Try again in a minute.");
  const meta = await res.json() as { type?: string; format?: string };
  if (meta.type !== "authenticated") throw new HttpError(502, "We couldn't switch this video to paid delivery. Try again in a minute.");
  return { format: cleanFormat(meta.format) };
}

function cleanFormat(value: unknown): string {
  return typeof value === "string" && /^[a-z0-9]{1,8}$/i.test(value) ? value.toLowerCase() : "mp4";
}

/** A playback link that expires. Only call after checking the viewer is entitled. */
export function signedVideoLink(publicId: string, format: string, creds: CloudCredentials, now = Date.now(), seconds = PAID_LINK_SECONDS): { url: string; expiresAt: string } {
  if (!PUBLIC_ID.test(publicId)) throw new HttpError(404, "Video unavailable.");
  const issued = Math.floor(now / 1000);
  const expires = issued + seconds;
  const params: Record<string, string> = {
    expires_at: String(expires), format: cleanFormat(format), public_id: publicId,
    timestamp: String(issued), type: "authenticated",
  };
  const query = new URLSearchParams({ ...params, api_key: creds.key, signature: signParams(params, creds.secret) });
  return {
    url: `https://api.cloudinary.com/v1_1/${creds.cloud}/video/download?${query.toString()}`,
    expiresAt: new Date(expires * 1000).toISOString(),
  };
}

/** The Cloudinary public id inside a res.cloudinary.com video URL, for posts that don't store one. */
export function publicIdFromVideoUrl(url: unknown, cloud: string): string | null {
  if (typeof url !== "string") return null;
  const m = url.split(/[?#]/)[0].match(/^https:\/\/res\.cloudinary\.com\/([^/]+)\/video\/upload\/(.+)$/);
  if (!m || m[1] !== cloud) return null;
  // Uploads always carry a version ("v1712345678"); everything after it is the public id. Without
  // one, drop leading transformation segments ("q_auto", "c_limit,w_720").
  const parts = m[2].split("/");
  const version = parts.findIndex((p) => /^v\d+$/.test(p));
  const rest = version >= 0 ? parts.slice(version + 1) : parts.filter((p, i) => !(i < parts.length - 1 && (p.includes(",") || /^[a-z]{1,2}_[a-z0-9]+$/.test(p))));
  const id = rest.join("/").replace(/\.[a-z0-9]{1,8}$/i, "");
  return PUBLIC_ID.test(id) ? id : null;
}

/**
 * A still image of a video, saved as its own small image asset. A paid part's poster can't come
 * from its video once that is private, so this is made (from the still public video) first.
 * Returns the image's URL.
 */
export async function stillFromVideo(publicId: string, imageId: string, creds: CloudCredentials, fetcher: Fetch = fetch, now = Date.now()): Promise<string> {
  if (!PUBLIC_ID.test(publicId) || !PUBLIC_ID.test(imageId)) throw new HttpError(400, "This video can't be protected.");
  const source = `https://res.cloudinary.com/${creds.cloud}/video/upload/so_1,w_720,c_limit,q_auto/${publicId}.jpg`;
  const params: Record<string, string> = { overwrite: "true", public_id: imageId, timestamp: String(Math.floor(now / 1000)) };
  const body = new URLSearchParams({ ...params, file: source, api_key: creds.key, signature: signParams(params, creds.secret) });
  const res = await fetcher(`https://api.cloudinary.com/v1_1/${creds.cloud}/image/upload`, {
    method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" }, cache: "no-store",
  });
  const meta = res.ok ? await res.json() as { secure_url?: string } : {};
  if (typeof meta.secure_url !== "string" || !meta.secure_url.startsWith("https://res.cloudinary.com/"))
    throw new HttpError(502, "We couldn't make a cover for this part. Try again in a minute.");
  return meta.secure_url;
}

import "server-only";
import { createHash } from "node:crypto";
import { HttpError } from "./firebaseAdmin";
import { adultFromDate, ageOn, MIN_AGE, type BirthDate } from "../agePolicy";

/**
 * Server side of age protection (see lib/agePolicy.ts). ID photos for the adult check are
 * uploaded straight to Cloudinary as `authenticated` assets (no public URL exists), only after
 * this server signs the exact public_id, and an admin sees them through a short-lived signed
 * link. They are destroyed as soon as the admin decides. This costs nothing beyond normal storage:
 * no paid ID-checking service is involved.
 */

export const ID_FOLDER = "adult-id";

export function cloudConfig() {
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const key = process.env.CLOUDINARY_API_KEY;
  const secret = process.env.CLOUDINARY_API_SECRET;
  if (!cloud || !key || !secret || !/^[a-zA-Z0-9_-]+$/.test(cloud))
    throw new HttpError(503, "ID uploads aren't available right now. Please try again later.");
  return { cloud, key, secret };
}

export function sign(params: Record<string, string>, secret: string): string {
  const canonical = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
  return createHash("sha1").update(canonical + secret).digest("hex");
}

/** A stable, non-reversible folder per account, so a public_id proves whose upload it is. */
export function ownerKey(uid: string): string {
  return createHash("sha256").update(`adult-id:${uid}`).digest("hex").slice(0, 32);
}

export function idPrefix(uid: string): string {
  return `${ID_FOLDER}/${ownerKey(uid)}/`;
}

export function validIdAsset(uid: string, publicId: unknown, format: unknown): publicId is string {
  return typeof publicId === "string" && publicId.startsWith(idPrefix(uid))
    && /^[a-f0-9]{32}$/.test(publicId.slice(idPrefix(uid).length))
    && typeof format === "string" && /^(jpg|jpeg|png|webp|heic|heif)$/i.test(format);
}

/** A 5-minute link an admin can open; nobody else ever gets one. */
export function signedIdUrl(publicId: string, format: string, seconds = 300): string {
  const { cloud, key, secret } = cloudConfig();
  const now = Math.floor(Date.now() / 1000);
  const params: Record<string, string> = {
    expires_at: String(now + seconds), format, public_id: publicId, timestamp: String(now), type: "authenticated",
  };
  const query = new URLSearchParams({ ...params, api_key: key, signature: sign(params, secret) });
  return `https://api.cloudinary.com/v1_1/${cloud}/image/download?${query.toString()}`;
}

/** Deletes an ID photo. "not found" counts as done. Errors are returned, not thrown, so a
 * decision is never lost because Cloudinary hiccupped (the record keeps the id to retry). */
export async function destroyIdPhoto(publicId: string): Promise<boolean> {
  try {
    const { cloud, key, secret } = cloudConfig();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const params = { invalidate: "true", public_id: publicId, timestamp, type: "authenticated" };
    const form = new FormData();
    for (const [k, v] of Object.entries(params)) form.append(k, v);
    form.append("api_key", key);
    form.append("signature", sign(params, secret));
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/destroy`, { method: "POST", body: form });
    const data = (await res.json().catch(() => ({}))) as { result?: string };
    return res.ok && (data.result === "ok" || data.result === "not found");
  } catch {
    return false;
  }
}

/** The profile fields a recorded date of birth implies. */
export function profileAgeFields(birth: BirthDate, now: Date, confirmedAt: string) {
  return {
    ageConfirmedAt: confirmedAt,
    adultFrom: adultFromDate(birth),
    ageBlocked: ageOn(birth, now) < MIN_AGE,
  };
}

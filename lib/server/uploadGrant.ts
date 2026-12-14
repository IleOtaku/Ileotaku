import "server-only";
import type { Firestore } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import { signParams } from "./protectedVideo";

/**
 * Signed Cloudinary uploads (replaces the browser's unsigned preset). The browser asks
 * /api/cloudinary/sign for a grant for one folder and resource type; the server checks the folder
 * belongs to the caller (their uid, a work they own, or a conversation they're in) and signs it.
 * A grant can't be reused for another folder: the folder is part of the signature.
 */

export type UploadResource = "image" | "video" | "raw";

const SEG = "([A-Za-z0-9_-]{1,128})";
type Scope = { kind: "user"; uid: string } | { kind: "work"; workId: string } | { kind: "dm"; convoId: string };
interface FolderRule { pattern: RegExp; scope: (m: RegExpMatchArray) => Scope; raw?: boolean }

/** Every folder the web app uploads to. Anything else is refused. */
const FOLDERS: FolderRule[] = [
  { pattern: new RegExp(`^(?:avatars|covers|ads|stickers|feedComments|group-photos|wallpapers|stories)/${SEG}$`), scope: (m) => ({ kind: "user", uid: m[1] }) },
  { pattern: new RegExp(`^sounds/${SEG}$`), scope: (m) => ({ kind: "user", uid: m[1] }), raw: true },
  { pattern: new RegExp(`^feed/(?:images|videos)/${SEG}$`), scope: (m) => ({ kind: "user", uid: m[1] }) },
  { pattern: new RegExp(`^feed/${SEG}/covers$`), scope: (m) => ({ kind: "user", uid: m[1] }) },
  { pattern: new RegExp(`^animations/${SEG}/${SEG}(?:/art)?$`), scope: (m) => ({ kind: "user", uid: m[1] }) },
  { pattern: new RegExp(`^animations/${SEG}/${SEG}/subtitles$`), scope: (m) => ({ kind: "user", uid: m[1] }), raw: true },
  { pattern: new RegExp(`^chapters/${SEG}/ch\\d{1,5}$`), scope: (m) => ({ kind: "work", workId: m[1] }) },
  // Web: dms/{conversation}[/voice]. Mobile: dms/{conversation}/{uid}.
  { pattern: new RegExp(`^dms/${SEG}(?:/${SEG})?$`), scope: (m) => ({ kind: "dm", convoId: m[1] }), raw: true },
];

/** Raster images only: no SVG (it can carry script). */
export const IMAGE_FORMATS = "jpg,png,gif,webp,avif,heic,heif,bmp,tiff";

export function parseFolder(folder: unknown, resource: unknown): { folder: string; resource: UploadResource; scope: Scope } {
  if (resource !== "image" && resource !== "video" && resource !== "raw") throw new HttpError(400, "Invalid upload type.");
  if (typeof folder !== "string" || folder.length > 300) throw new HttpError(400, "Invalid upload folder.");
  for (const rule of FOLDERS) {
    const m = folder.match(rule.pattern);
    if (!m) continue;
    if (resource === "raw" && !rule.raw) throw new HttpError(400, "That kind of file can't be uploaded here.");
    return { folder, resource, scope: rule.scope(m) };
  }
  throw new HttpError(400, "Invalid upload folder.");
}

export async function assertCanUploadTo(db: Firestore, uid: string, isAdmin: boolean, scope: Scope): Promise<void> {
  if (isAdmin) return;
  if (scope.kind === "user") {
    if (scope.uid !== uid) throw new HttpError(403, "You can only upload to your own folders.");
    return;
  }
  if (scope.kind === "work") {
    const [published, work] = await Promise.all([
      db.collection("publishedSeries").doc(scope.workId).get(),
      db.collection("creatorWorks").doc(scope.workId).get(),
    ]);
    if (published.data()?.authorId === uid || work.data()?.creatorId === uid) return;
    throw new HttpError(403, "You can only upload pages for your own series.");
  }
  const convo = await db.collection("conversations").doc(scope.convoId).get();
  const participants = convo.data()?.participants;
  if (!Array.isArray(participants) || !participants.includes(uid)) throw new HttpError(403, "You are not in this conversation.");
}

export interface UploadGrant {
  cloud: string; apiKey: string; timestamp: string; signature: string; folder: string;
  uploadPreset?: string; allowedFormats?: string;
}

/** The signed fields must be sent exactly as returned (Cloudinary recomputes the signature). */
export function signUpload(
  folder: string, resource: UploadResource,
  creds: { cloud: string; key: string; secret: string }, preset: string | undefined, now = Date.now(),
): UploadGrant {
  const timestamp = String(Math.floor(now / 1000));
  const params: Record<string, string> = { folder, timestamp };
  // Keep the account's preset (its transformations/moderation) when one is configured.
  if (preset && /^[A-Za-z0-9_-]{1,100}$/.test(preset)) params.upload_preset = preset;
  if (resource === "image") params.allowed_formats = IMAGE_FORMATS;
  return {
    cloud: creds.cloud, apiKey: creds.key, timestamp, folder, signature: signParams(params, creds.secret),
    ...(params.upload_preset ? { uploadPreset: params.upload_preset } : {}),
    ...(params.allowed_formats ? { allowedFormats: params.allowed_formats } : {}),
  };
}

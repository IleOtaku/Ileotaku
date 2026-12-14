/**
 * Client-side Cloudinary upload helpers. Cloudinary is the media host for every user-uploaded
 * file: avatars, series cover art, feed images/videos, chapter pages, DM attachments, sounds.
 *
 * Every upload is SIGNED: the browser first asks /api/cloudinary/sign for a grant for one folder
 * and resource type, and the server checks the folder belongs to the caller (their own uid, a
 * series they own, a conversation they're in) before signing it (lib/server/uploadGrant.ts). The
 * API secret never reaches the browser, and nobody can upload to the account without signing in.
 * Grants are cached for a few minutes per folder so a 40-page chapter doesn't ask 40 times.
 * Deletion goes through /api/cloudinary/delete (signed in, owner or admin only).
 */

const CLOUD_NAME = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
/** Only used if the server reports signing isn't configured (HTTP 503), so a deploy without the
 * API key/secret doesn't break every upload. Once the preset is switched to Signed in Cloudinary,
 * this path stops working and signing is the only way in. */
const LEGACY_PRESET = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;

function assertConfigured(): void {
  if (!CLOUD_NAME) {
    throw new Error(
      "Cloudinary isn't configured — set NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME (and the server's " +
        "CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET) in .env.local."
    );
  }
}

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
}

interface CloudinaryApiResponse {
  secure_url: string;
  public_id: string;
  error?: { message: string };
}

type ResourceType = "image" | "video" | "raw";

interface UploadGrant {
  cloud: string; apiKey: string; timestamp: string; signature: string; folder: string;
  uploadPreset?: string; allowedFormats?: string;
  /** Set only on the not-configured fallback: send the preset unsigned. */
  unsigned?: true;
}

/** Cloudinary accepts a signature for an hour; reuse one for at most 10 minutes. */
const GRANT_TTL_MS = 10 * 60 * 1000;
const grants = new Map<string, { at: number; grant: Promise<UploadGrant> }>();

function uploadGrant(folder: string, resourceType: ResourceType): Promise<UploadGrant> {
  const key = resourceType + "|" + folder;
  const cached = grants.get(key);
  if (cached && Date.now() - cached.at < GRANT_TTL_MS) return cached.grant;
  const grant = requestGrant(folder, resourceType);
  grants.set(key, { at: Date.now(), grant });
  grant.catch(() => grants.delete(key));
  return grant;
}

async function requestGrant(folder: string, resourceType: ResourceType): Promise<UploadGrant> {
  const { auth } = await import("./firebase");
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in to upload.");
  const response = await fetch("/api/cloudinary/sign", {
    method: "POST",
    headers: { Authorization: `Bearer ${await user.getIdToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ folder, resourceType }),
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as Partial<UploadGrant> & { message?: string };
  if (response.status === 503 && LEGACY_PRESET && CLOUD_NAME)
    return { cloud: CLOUD_NAME, apiKey: "", timestamp: "", signature: "", folder, uploadPreset: LEGACY_PRESET, unsigned: true };
  if (!response.ok) throw new Error(data.message ?? "Upload permission was denied. Please try again.");
  return data as UploadGrant;
}

/**
 * Uploads a File OR a raw Blob (MediaRecorder's voice-note output has no File wrapper) to one of
 * Cloudinary's resource-type endpoints. XMLHttpRequest rather than fetch, because fetch has no
 * upload-progress event. Cloudinary treats audio as video (there's no /audio/ endpoint), and
 * /raw/upload takes any file type.
 */
async function uploadToCloudinary(
  file: File | Blob,
  folder: string,
  resourceType: ResourceType,
  onProgress?: (percent: number) => void,
  filename?: string,
  failure = "Upload failed. Please try again.",
): Promise<CloudinaryUploadResult> {
  assertConfigured();
  const grant = await uploadGrant(folder, resourceType);
  return new Promise((resolve, reject) => {
    const form = new FormData();
    if (filename) form.append("file", file, filename);
    else form.append("file", file);
    if (!grant.unsigned) {
      form.append("api_key", grant.apiKey);
      form.append("timestamp", grant.timestamp);
      form.append("signature", grant.signature);
    }
    form.append("folder", grant.folder);
    if (grant.uploadPreset) form.append("upload_preset", grant.uploadPreset);
    if (grant.allowedFormats) form.append("allowed_formats", grant.allowedFormats);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `https://api.cloudinary.com/v1_1/${grant.cloud}/${resourceType}/upload`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };

    xhr.onload = () => {
      let data: CloudinaryApiResponse;
      try {
        data = JSON.parse(xhr.responseText) as CloudinaryApiResponse;
      } catch {
        reject(new Error(failure));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.secure_url) {
        resolve({ secureUrl: data.secure_url, publicId: data.public_id });
      } else {
        // A stale grant (clock skew, expiry) shouldn't stick: the next try signs afresh.
        if (xhr.status === 401) grants.delete(resourceType + "|" + folder);
        reject(new Error(data.error?.message ?? failure));
      }
    };
    xhr.onerror = () => reject(new Error(failure));

    xhr.send(form);
  });
}

/** Beta feedback bug: "Voice note keeps sending the same voice recording". Every voice note was
 * uploaded under the literal filename "voice-message.webm", so every one after the first landed
 * on the same Cloudinary public_id and Cloudinary kept serving the FIRST recording. A unique
 * filename per recording (timestamp + random suffix) gives every voice note its own public_id. */
export function uploadVoiceNote(blob: Blob, folder: string, onProgress?: (percent: number) => void) {
  // Extension follows what the browser actually recorded (Safari produces MP4/AAC, not WebM).
  const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
  const uniqueName = `voice-message-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  return uploadToCloudinary(blob, folder, "video", onProgress, uniqueName);
}

/** "📁 File — any file type up to 25MB" in DMs, and animation subtitles. */
export function uploadAnyFile(file: File, folder: string, onProgress?: (percent: number) => void) {
  return uploadToCloudinary(file, folder, "raw", onProgress, file.name);
}

/** uploadImage with upload-progress reporting (DM image attachments, wallpapers). */
export function uploadImageWithProgress(file: File, folder: string, onProgress?: (percent: number) => void) {
  return uploadToCloudinary(file, folder, "image", onProgress, file.name);
}

/** Uploads an image file (or a cropped Blob) to Cloudinary under `folder`. */
export function uploadImage(file: File | Blob, folder: string): Promise<CloudinaryUploadResult> {
  return uploadToCloudinary(file, folder, "image", undefined, undefined, "Image upload failed. Please try again.");
}

/** Uploads a video file to Cloudinary under `folder`, reporting real upload progress. */
export function uploadVideo(
  file: File,
  folder: string,
  onProgress?: (percent: number) => void
): Promise<CloudinaryUploadResult> {
  return uploadToCloudinary(file, folder, "video", onProgress, undefined, "Video upload failed. Please try again.");
}

/** Uploads an audio file to Cloudinary's `/raw/upload` endpoint under `folder` — Cloudinary has
 * no dedicated "audio" resource type; raw is the correct one for non-image/video files. */
export function uploadAudio(file: File, folder: string): Promise<CloudinaryUploadResult> {
  return uploadToCloudinary(file, folder, "raw", undefined, undefined, "Audio upload failed. Please try again.");
}

/** Deletes the Cloudinary file behind one of the signed-in creator's own sounds. The server looks
 * the file up from the sound record and checks ownership, so a client can never name an arbitrary
 * file. Call it BEFORE deleting the sound record. Admins can also remove any file by public_id
 * through the same route (moderation), which this helper doesn't expose. */
export async function deleteSoundFile(soundId: string): Promise<void> {
  const { authenticatedJson } = await import("./apiClient");
  await authenticatedJson<{ success: boolean }>("/api/cloudinary/delete", { soundId });
}

/**
 * Appends Cloudinary's on-the-fly transformation segment (`f_auto,q_auto[,w_WIDTH]`) into a
 * `secure_url`, right after the `/upload/` (or `/raw/upload/`) segment every Cloudinary delivery
 * URL has — this is how Cloudinary serves a re-encoded, resized, format-negotiated (WebP/AVIF
 * when the browser supports it) version of the SAME uploaded asset without a separate upload or
 * server-side image pipeline. Returns the url unchanged if it isn't a Cloudinary URL at all (so
 * callers can pass any image url through this defensively).
 */
export function getOptimizedImageUrl(url: string, width?: number, quality: number | "auto" = "auto"): string {
  if (!url || !url.includes("res.cloudinary.com")) return url;
  const marker = url.includes("/upload/") ? "/upload/" : url.includes("/raw/upload/") ? "/raw/upload/" : null;
  if (!marker) return url;

  const transforms = ["f_auto", `q_${quality}`];
  if (width) transforms.push(`w_${width}`);

  return url.replace(marker, `${marker}${transforms.join(",")}/`);
}

/** Cloudinary auto-generates a poster frame for any uploaded video simply by requesting its own
 * `/video/upload/` URL with an IMAGE file extension instead of the original video one (Cloudinary
 * detects the mismatch and returns a still frame) — this swaps a video's own secure_url into that
 * thumbnail form, optionally with `so_auto` (a "smart" frame offset) if it isn't already present.
 * Returns the url unchanged if it isn't a Cloudinary video url.
 *
 * Beta feedback bug (confirmed still broken on a later regression pass — profile posts grid
 * showed broken images for every video post): a PRIOR fix here rewrote the path to
 * `/image/upload/so_auto/...`, believing that switching resource type was Cloudinary's documented
 * mechanism for deriving a still image from a video. It genuinely is not — that URL 404s (checked
 * directly against this project's own Cloudinary account: `.../image/upload/so_auto/.../x.jpg` →
 * 404). Cloudinary's actual documented behavior keeps the `/video/upload/` path exactly as-is and
 * only swaps the file extension: `.../video/upload/so_auto/.../x.jpg` → 200, a real JPEG frame.
 * Every video post's poster has been broken since the ORIGINAL (pre-`so_auto`) version of this
 * function too, since that one changed neither the resource path's implicit type nor the
 * extension — the fix now is to leave `/video/upload/` alone and just handle the extension +
 * so_auto insertion. */
export function getVideoThumbnail(videoUrl: string): string {
  if (!videoUrl || !videoUrl.includes("res.cloudinary.com") || !videoUrl.includes("/video/upload/")) {
    return videoUrl;
  }
  const withOffset = videoUrl.includes("/video/upload/so_")
    ? videoUrl
    : videoUrl.replace("/video/upload/", "/video/upload/so_auto/");
  return withOffset.replace(/\.[a-zA-Z0-9]+(\?.*)?$/, ".jpg$1");
}

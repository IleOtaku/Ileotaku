"use client";
import { auth } from "@/lib/firebase";

export interface PrivateDMAsset {
  publicId: string;
  resourceType: "image" | "video";
  format: string;
}
interface UploadGrant {
  cloud: string;
  apiKey: string;
  timestamp: string;
  signature: string;
  publicId: string;
  resourceType: "image" | "video";
  type: "authenticated";
  overwrite: "false";
  maxBytes: number;
}
async function privateRequest<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const current = auth.currentUser;
  if (!current) throw new Error("Sign in to send or view private media.");
  const token = await current.getIdToken();
  const response = await fetch(path, {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify(payload),
  });
  const parsed = await response.json().catch(() => ({})) as T & { message?: string };
  if (!response.ok) throw new Error(parsed.message || "Private media request was denied.");
  return parsed;
}

/** Signed, authenticated Cloudinary upload. No unsigned/public-media fallback. */
export async function uploadPrivateDM(
  file: File, conversationId: string, resourceType: "image" | "video",
  onProgress?: (percentage: number) => void,
): Promise<PrivateDMAsset> {
  if (!(resourceType === "image" ? file.type.startsWith("image/") : file.type.startsWith("video/")))
    throw new Error("Unsupported private media type.");
  const grant = await privateRequest<UploadGrant>("/api/dms/private-media/upload",
    { conversationId, resourceType });
  if (file.size <= 0 || file.size > grant.maxBytes)
    throw new Error("Private file exceeds the upload limit (15 MB for images, 50 MB for videos).");
  const form = new FormData();
  form.append("file", file);
  form.append("api_key", grant.apiKey);
  form.append("timestamp", grant.timestamp);
  form.append("signature", grant.signature);
  form.append("public_id", grant.publicId);
  form.append("type", "authenticated");
  form.append("overwrite", "false");
  const response = await new Promise<{ public_id?: string; format?: string; type?: string; resource_type?: string; error?: { message?: string } }>((resolve,reject)=>{
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `https://api.cloudinary.com/v1_1/${grant.cloud}/${resourceType}/upload`);
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && onProgress) onProgress(Math.round(event.loaded/event.total*100));
    };
    xhr.onload = () => {
      try { resolve(JSON.parse(xhr.responseText)); }
      catch { reject(new Error("Private upload returned invalid media metadata.")); }
    };
    xhr.onerror = () => reject(new Error("Private upload failed. Please retry."));
    xhr.send(form);
  });
  if (response.public_id !== grant.publicId || response.type !== "authenticated" ||
      response.resource_type !== resourceType || !response.format)
    throw new Error(response.error?.message || "Private upload was not confirmed. Nothing was sent.");
  return { publicId: grant.publicId, resourceType, format: response.format };
}

export async function openPrivateDM(conversationId: string, messageId: string) {
  return privateRequest<{ urls: string[]; expiresInSeconds: number }>(
    "/api/dms/private-media/open", { conversationId, messageId });
}

/** View-once text sent from the app: the words are released only under the message's view rule. */
export async function openPrivateText(conversationId: string, messageId: string) {
  return privateRequest<{ text: string; expiresAt?: string }>(
    "/api/dms/private-text/open", { conversationId, messageId });
}

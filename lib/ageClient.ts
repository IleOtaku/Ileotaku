/**
 * Browser side of age protection (lib/agePolicy.ts). Everything that matters goes through the
 * server; the only profile field a person writes themselves is `showExplicit`, which does nothing
 * until an admin has checked their ID.
 */
import { authenticatedJson } from "./apiClient";
import { updateUserPrefs } from "./firestore";

/** Records the signed-in person's date of birth ("YYYY-MM-DD"). Works once; then it's locked. */
export async function confirmBirthDate(birthDate: string): Promise<{ ageBlocked: boolean }> {
  return authenticatedJson<{ success: boolean; ageBlocked: boolean }>("/api/account/age", { birthDate });
}

interface UploadGrant {
  cloud: string; apiKey: string; publicId: string; timestamp: string; signature: string; maxBytes: number;
}

/** Uploads a photo of an ID privately (no public link exists) and puts it in the admin queue. */
export async function submitAdultId(file: File, onProgress?: (pct: number) => void): Promise<void> {
  if (!file.type.startsWith("image/")) throw new Error("Choose a photo (JPG, PNG or WebP).");
  const grant = await authenticatedJson<UploadGrant>("/api/account/adult-verification", { action: "upload" });
  if (file.size <= 0 || file.size > grant.maxBytes) throw new Error("That photo is too big (10 MB at most).");
  const form = new FormData();
  form.append("file", file);
  form.append("api_key", grant.apiKey);
  form.append("timestamp", grant.timestamp);
  form.append("signature", grant.signature);
  form.append("public_id", grant.publicId);
  form.append("type", "authenticated");
  form.append("overwrite", "false");
  const uploaded = await new Promise<{ public_id?: string; format?: string; type?: string; error?: { message?: string } }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `https://api.cloudinary.com/v1_1/${grant.cloud}/image/upload`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => { try { resolve(JSON.parse(xhr.responseText)); } catch { reject(new Error("The upload didn't finish. Try again.")); } };
    xhr.onerror = () => reject(new Error("The upload failed. Check your connection and try again."));
    xhr.send(form);
  });
  if (uploaded.public_id !== grant.publicId || uploaded.type !== "authenticated" || !uploaded.format)
    throw new Error(uploaded.error?.message || "The upload didn't finish. Try again.");
  await authenticatedJson("/api/account/adult-verification", { action: "submit", publicId: grant.publicId, format: uploaded.format });
}

export async function setShowExplicit(uid: string, value: boolean): Promise<void> {
  await updateUserPrefs(uid, { showExplicit: value });
}

/* ------------------------------------------------------------------ admins */

export async function adminViewAdultId(uid: string): Promise<{ url: string; birthDate: string | null }> {
  return authenticatedJson("/api/admin/age", { action: "view", uid });
}

export async function adminDecideAdultId(uid: string, approve: boolean, note: string): Promise<{ photoDeleted: boolean }> {
  return authenticatedJson("/api/admin/age", { action: approve ? "approve" : "reject", uid, note });
}

export async function adminSetBirthDate(uid: string, birthDate: string, note: string): Promise<{ ageBlocked: boolean; adult: boolean }> {
  return authenticatedJson("/api/admin/age", { action: "setBirthDate", uid, birthDate, note });
}

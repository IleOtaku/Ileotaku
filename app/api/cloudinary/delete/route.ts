import { createHash } from "node:crypto";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

/**
 * Deletes a Cloudinary asset. Cloudinary's destroy API needs a SIGNED request (a SHA1 of the
 * sorted params with the account's API secret appended), and that secret must never reach the
 * browser, so deletion lives here.
 *
 * This route used to accept any public_id from anyone, signed in or not: since public_ids are
 * visible in every media URL, anyone could erase any image, video or sound on the platform. Now:
 *  - the caller must be signed in;
 *  - a creator may delete only the file behind their OWN sound ({ soundId }), looked up from the
 *    sound record server-side (never a client-supplied public_id);
 *  - an admin may delete any asset by { publicId, resourceType } for moderation.
 */
export const dynamic = "force-dynamic";

const PUBLIC_ID = /^[\w\-./]{1,255}$/;
const TYPES = new Set(["image", "video", "raw"]);

async function destroy(publicId: string, resourceType: string) {
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) throw new HttpError(500, "Cloudinary isn't configured on the server.");
  const timestamp = Math.round(Date.now() / 1000);
  const signature = createHash("sha1").update(`public_id=${publicId}&timestamp=${timestamp}${apiSecret}`).digest("hex");
  const form = new FormData();
  form.append("public_id", publicId);
  form.append("timestamp", String(timestamp));
  form.append("api_key", apiKey);
  form.append("signature", signature);
  // The destroy endpoint is scoped by resource type: it must match the upload endpoint used.
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/destroy`, { method: "POST", body: form });
  const data = (await res.json().catch(() => ({}))) as { result?: string };
  // "not found" means it's already gone, which is what the caller wanted.
  if (!res.ok || (data.result !== "ok" && data.result !== "not found")) throw new HttpError(502, data.result ?? "Delete failed.");
}

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = (await request.json().catch(() => ({}))) as { soundId?: unknown; publicId?: unknown; resourceType?: unknown };
    const isAdmin = caller.profile.isAdmin === true;

    if (typeof body.soundId === "string") {
      if (!/^[\w-]{1,128}$/.test(body.soundId)) throw new HttpError(400, "Invalid sound.");
      const sound = await adminDb().collection("sounds").doc(body.soundId).get();
      if (!sound.exists) return Response.json({ success: true });
      const data = sound.data() ?? {};
      if (data.uploadedBy !== caller.uid && !isAdmin) throw new HttpError(403, "You can only delete your own sounds.");
      const publicId = typeof data.publicId === "string" ? data.publicId : "";
      if (publicId && PUBLIC_ID.test(publicId)) await destroy(publicId, "raw");
      return Response.json({ success: true });
    }

    if (!isAdmin) throw new HttpError(403, "Only an admin can delete media directly.");
    const publicId = typeof body.publicId === "string" ? body.publicId : "";
    const resourceType = typeof body.resourceType === "string" ? body.resourceType : "image";
    if (!PUBLIC_ID.test(publicId) || !TYPES.has(resourceType)) throw new HttpError(400, "Invalid file.");
    await destroy(publicId, resourceType);
    return Response.json({ success: true });
  });
}

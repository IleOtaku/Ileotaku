import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { VIDEO_LIMITS } from "@/lib/videoLimits";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function config() {
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const key = process.env.CLOUDINARY_API_KEY;
  const secret = process.env.CLOUDINARY_API_SECRET;
  if (!cloud || !key || !secret || !/^[a-zA-Z0-9_-]+$/.test(cloud))
    throw new HttpError(503, "Private media is not configured. Contact support; the upload was not sent.");
  return { cloud, key, secret };
}

function safeId(input: unknown): input is string {
  return typeof input === "string" && /^[A-Za-z0-9_-]{1,150}$/.test(input);
}
function cloudSignature(params: Record<string, string>, secret: string): string {
  const canonical = Object.keys(params).sort().map(k => k + "=" + params[k]).join("&");
  return createHash("sha1").update(canonical + secret).digest("hex");
}

export async function POST(request: Request) {
  return handle(async () => {
    const { uid, profile } = await authenticate(request);
    if (profile.isBanned === true) throw new HttpError(403, "Account is restricted.");
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const conversationId = body.conversationId;
    const resourceType = body.resourceType;
    if (!safeId(conversationId) || (resourceType !== "image" && resourceType !== "video"))
      throw new HttpError(400, "Invalid private media upload request.");

    const snap = await adminDb().collection("conversations").doc(conversationId).get();
    const convo = snap.data();
    if (!snap.exists || !Array.isArray(convo?.participants) || !convo.participants.includes(uid))
      throw new HttpError(403, "You are not in this conversation.");

    const { cloud, key, secret } = config();
    // Bounded grants so a compromised account cannot request unlimited
    // authenticated uploads. The counter is server-owned, never writable by
    // a browser via Firestore.
    const day = new Date().toISOString().slice(0, 10);
    const quotaRef = adminDb().collection("dmPrivateUploadQuotas").doc(uid + "_" + day);
    await adminDb().runTransaction(async tx => {
      const quota = await tx.get(quotaRef);
      const field = resourceType === "video" ? "videos" : "images";
      const current = Number(quota.data()?.[field] || 0);
      if (current >= (resourceType === "video" ? 10 : 50))
        throw new HttpError(429, "Daily private media upload limit reached.");
      tx.set(quotaRef, { [field]: current + 1, updatedAt: new Date().toISOString() }, { merge: true });
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const senderKey = createHash("sha256").update(uid).digest("hex").slice(0, 32);
    const publicId = `secure-dms/${conversationId}/${senderKey}/${randomUUID().replace(/-/g, "")}`;
    // Signed upload, fixed authenticated delivery type, no unsigned preset,
    // and a conversation-scoped server-generated public ID.
    const params = { public_id: publicId, timestamp, type: "authenticated", overwrite: "false" };
    return Response.json({
      cloud, apiKey: key, publicId, timestamp, type: "authenticated", overwrite: "false",
      signature: cloudSignature(params, secret), resourceType,
      maxBytes: resourceType === "image" ? 15 * 1024 * 1024 : VIDEO_LIMITS.dm.oba.maxBytes,
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

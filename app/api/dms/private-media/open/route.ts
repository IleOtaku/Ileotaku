import "server-only";
import { createHash } from "node:crypto";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PrivateAsset = { publicId: string; resourceType: "image" | "video"; format: string };
function safeId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,150}$/.test(value);
}
function safeAsset(value: unknown): value is PrivateAsset {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.publicId === "string" &&
    /^secure-dms\/[A-Za-z0-9_-]{1,150}\/[A-Za-z0-9_-]{1,150}\/[a-f0-9]{32}$/.test(item.publicId) &&
    (item.resourceType === "image" || item.resourceType === "video") &&
    typeof item.format === "string" && /^[a-zA-Z0-9]{1,8}$/.test(item.format);
}
function cloudConfig() {
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const key = process.env.CLOUDINARY_API_KEY;
  const secret = process.env.CLOUDINARY_API_SECRET;
  if (!cloud || !key || !secret || !/^[a-zA-Z0-9_-]+$/.test(cloud))
    throw new HttpError(503, "Private media access is temporarily unavailable.");
  return { cloud, key, secret };
}
function downloadUrl(asset: PrivateAsset, credentials: ReturnType<typeof cloudConfig>) {
  const now = Math.floor(Date.now() / 1000);
  const expiry = now + (asset.resourceType === "video" ? 600 : 120);
  const params: Record<string, string> = {
    expires_at: String(expiry), format: asset.format,
    public_id: asset.publicId, timestamp: String(now), type: "authenticated",
  };
  const ordered = Object.keys(params).sort();
  const signature = createHash("sha1").update(
    ordered.map(k => k + "=" + params[k]).join("&") + credentials.secret,
  ).digest("hex");
  const query = new URLSearchParams({ ...params, api_key: credentials.key, signature });
  // Cloudinary's expiry-bound signed API download URL. Unlike normal
  // /image/authenticated/s--signature--/... URLs, this actually EXPIRES.
  return `https://api.cloudinary.com/v1_1/${credentials.cloud}/${asset.resourceType}/download?${query.toString()}`;
}

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (!safeId(body.conversationId) || !safeId(body.messageId))
      throw new HttpError(400, "Invalid private-media request.");
    const db = adminDb();
    const conversation = await db.collection("conversations").doc(body.conversationId).get();
    if (!conversation.exists || !Array.isArray(conversation.data()?.participants) ||
        !conversation.data()?.participants.includes(caller.uid))
      throw new HttpError(403, "Not a participant.");
    const msgRef = conversation.ref.collection("messages").doc(body.messageId);
    const initial = await msgRef.get();
    const message = initial.data();
    if (!initial.exists || message?.isDeleted === true ||
        message?.viewSettings?.mode !== "view_once" ||
        !Array.isArray(message?.privateMedia) || message.privateMedia.length < 1 ||
        message.privateMedia.length > 10 || !message.privateMedia.every(safeAsset))
      throw new HttpError(404, "Private media unavailable.");

    const assets = message.privateMedia as PrivateAsset[];
    const senderKey = createHash("sha256").update(String(message.senderId)).digest("hex").slice(0, 32);
    if (!assets.every(a => a.publicId.startsWith(`secure-dms/${body.conversationId}/${senderKey}/`)))
      throw new HttpError(403, "Media ownership verification failed.");

    const credentials = cloudConfig();
    // Validate Cloudinary resource type and authenticated access before spending
    // the viewer's single view. An orphaned upload should never consume it.
    for (const asset of assets) {
      const escaped = asset.publicId.split("/").map(encodeURIComponent).join("/");
      const endpoint = `https://api.cloudinary.com/v1_1/${credentials.cloud}/resources/${asset.resourceType}/authenticated/${escaped}`;
      const auth = Buffer.from(credentials.key + ":" + credentials.secret).toString("base64");
      const response = await fetch(endpoint, { headers: { Authorization: "Basic " + auth }, cache: "no-store" });
      if (!response.ok) throw new HttpError(404, "Private media upload is not available.");
      const meta = await response.json() as { public_id?: string; type?: string; resource_type?: string; format?: string };
      if (meta.public_id !== asset.publicId || meta.type !== "authenticated" ||
          meta.resource_type !== asset.resourceType || meta.format !== asset.format)
        throw new HttpError(403, "Private media verification failed.");
    }

    const isSender = message.senderId === caller.uid;
    if (!isSender) {
      const receipt = msgRef.collection("privateViewReceipts").doc(caller.uid);
      await db.runTransaction(async tx => {
        const [latest, viewed] = await Promise.all([tx.get(msgRef), tx.get(receipt)]);
        if (!latest.exists || latest.data()?.isDeleted === true || viewed.exists ||
            latest.data()?.viewSettings?.mode !== "view_once")
          throw new HttpError(410, "This view-once message has already been opened.");
        const settings = latest.data()?.viewSettings || {};
        if (Array.isArray(settings.hiddenFor) && settings.hiddenFor.includes(caller.uid))
          throw new HttpError(410, "This media has expired.");
        const now = new Date().toISOString();
        tx.create(receipt, { viewerUid: caller.uid, viewedAt: now, conversationId: body.conversationId });
        tx.update(msgRef, {
          "viewSettings.viewCount": FieldValue.increment(1),
          "viewSettings.viewedBy": FieldValue.arrayUnion({ uid: caller.uid, viewedAt: now }),
          ...(!settings.firstOpenedAt ? { "viewSettings.firstOpenedAt": now } : {}),
        });
      });
    }

    return Response.json({ urls: assets.map(a => downloadUrl(a, credentials)), expiresInSeconds: assets.some(a => a.resourceType === "video") ? 600 : 120 },
      { headers: { "Cache-Control": "private, no-store", "Pragma": "no-cache" } });
  });
}

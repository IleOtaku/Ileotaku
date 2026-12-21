import "server-only";
import { createHash } from "node:crypto";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { FieldValue } from "firebase-admin/firestore";
import { detectClient } from "@/lib/server/usageMetrics";
import { validPrivateSettings, privateViewAllowed, privateViewExpiry } from "@/lib/privateViewPolicy";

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
function downloadUrl(asset: PrivateAsset, credentials: ReturnType<typeof cloudConfig>, seconds: number) {
  const now = Math.floor(Date.now() / 1000);
  const expiry = now + seconds;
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
        !validPrivateSettings(message?.viewSettings) ||
        !Array.isArray(message?.privateMedia) || message.privateMedia.length < 1 ||
        message.privateMedia.length > 10 || !message.privateMedia.every(safeAsset))
      throw new HttpError(404, "Private media unavailable.");
    // The website can't stop screenshots, so view-once media only opens in the app. Checked before
    // anything is fetched or the single view is spent.
    if (message.viewSettings.mode === "view_once" && message.senderId !== caller.uid &&
        detectClient(request.headers.get("user-agent"), request.headers.get("x-ileotaku-client")) !== "app")
      throw new HttpError(403, "View-once messages open only in the IleOtaku app.");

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

    let expiresAt = Infinity;
    const receipt = msgRef.collection("privateViewReceipts").doc(caller.uid);
    await db.runTransaction(async tx => {
      const [latest, viewed, currentConversation] = await Promise.all([tx.get(msgRef), tx.get(receipt), tx.get(conversation.ref)]);
      const current = latest.data(), settings = current?.viewSettings;
      if (!currentConversation.exists || !currentConversation.data()?.participants?.includes(caller.uid))
        throw new HttpError(403, "You are no longer a participant.");
      if (!latest.exists || !current || current.isDeleted || current?.deletedFor?.includes(caller.uid) ||
          !validPrivateSettings(settings) || JSON.stringify(current.privateMedia) !== JSON.stringify(assets) || current.senderId !== message.senderId)
        throw new HttpError(410, "This private media is no longer available.");
      const now = Date.now(), isSender = current.senderId === caller.uid;
      const conversationExpiry = !current.isKept && current.expiresAt ? Date.parse(current.expiresAt) : Infinity;
      expiresAt = Math.min(privateViewExpiry(settings, now), conversationExpiry);
      if (now >= expiresAt || Number.isNaN(expiresAt) ||
          (!isSender && !privateViewAllowed(settings, caller.uid, viewed.data()?.viewedAt, now)))
        throw new HttpError(410, "This media has expired or its view limit was reached.");
      if (!isSender) {
        const stamp = new Date(now).toISOString();
        const receiptData = { viewerUid: caller.uid, viewedAt: stamp, conversationId: body.conversationId };
        // Daily-view links may be opened again after their cooldown. Create the
        // first receipt atomically, then refresh an existing eligible receipt.
        if (viewed.exists) tx.update(receipt, { viewedAt: stamp });
        else tx.create(receipt, receiptData);
        tx.update(msgRef, {
          "viewSettings.viewCount": FieldValue.increment(1),
          "viewSettings.viewedBy": FieldValue.arrayUnion({ uid: caller.uid, viewedAt: stamp }),
          ...(!settings.firstOpenedAt ? { "viewSettings.firstOpenedAt": stamp } : {}),
          ...(settings.mode === "timed" ? { "viewSettings.expiresAt": new Date(expiresAt).toISOString() } : {}),
        });
      }
    });
    const maximum = assets.some(a => a.resourceType === "image") ? 120 : 600;
    const seconds = Math.min(maximum, Math.floor((expiresAt - Date.now()) / 1000));
    if (seconds < 1) throw new HttpError(410, "This media has expired.");
    return Response.json({ urls: assets.map(a => downloadUrl(a, credentials, seconds)), expiresInSeconds: seconds },
      { headers: { "Cache-Control": "private, no-store", "Pragma": "no-cache" } });
  });
}

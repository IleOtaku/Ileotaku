import { randomUUID } from "node:crypto";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { adultCheckState } from "@/lib/agePolicy";
import { cloudConfig, idPrefix, sign, validIdAsset } from "@/lib/server/ageRecords";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
const MAX_UPLOADS_PER_DAY = 5;

/**
 * The adult ID check, step by step:
 *   { action: "upload" } → this server signs a one-off private upload (an `authenticated`
 *       Cloudinary asset under a folder only this account's uploads can use)
 *   the browser uploads the photo straight to Cloudinary with that signature
 *   { action: "submit", publicId, format } → the request joins the admin queue
 * An admin then approves or rejects it (POST /api/admin/age), and the photo is deleted.
 * Only someone whose recorded date of birth makes them 18+ can apply.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const { uid, profile } = await authenticate(request);
    if (profile.isBanned === true) throw new HttpError(403, "Account is restricted.");
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; publicId?: unknown; format?: unknown };
    const state = adultCheckState(profile);
    if (state === "not_confirmed") throw new HttpError(409, "Confirm your date of birth first.");
    if (state === "too_young") throw new HttpError(403, "You need to be 18 or over.");
    if (state === "verified") throw new HttpError(409, "You're already verified.");
    if (state === "pending") throw new HttpError(409, "Your ID is already waiting for review.");
    const rejection = profile.adultVerification as { submittedAt?: string } | undefined;
    if (state === "rejected" && rejection?.submittedAt && Date.now() - Date.parse(rejection.submittedAt) < RETRY_AFTER_MS)
      throw new HttpError(429, "You can try again 24 hours after your last request.");

    const db = adminDb();
    if (body.action === "upload") {
      // Bounded, server-owned counter so an account can't fill storage with uploads it never submits.
      const day = new Date().toISOString().slice(0, 10);
      const quotaRef = db.collection("ageUploadQuotas").doc(`${uid}_${day}`);
      await db.runTransaction(async (tx) => {
        const quota = await tx.get(quotaRef);
        const used = Number(quota.data()?.uploads || 0);
        if (used >= MAX_UPLOADS_PER_DAY) throw new HttpError(429, "Too many uploads today. Try again tomorrow.");
        tx.set(quotaRef, { uploads: used + 1, updatedAt: new Date().toISOString() }, { merge: true });
      });
      const { cloud, key, secret } = cloudConfig();
      const timestamp = String(Math.floor(Date.now() / 1000));
      const publicId = `${idPrefix(uid)}${randomUUID().replace(/-/g, "")}`;
      const params = { overwrite: "false", public_id: publicId, timestamp, type: "authenticated" };
      return Response.json({
        cloud, apiKey: key, publicId, timestamp, type: "authenticated", overwrite: "false",
        signature: sign(params, secret), maxBytes: 10 * 1024 * 1024,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }

    if (body.action === "submit") {
      if (!validIdAsset(uid, body.publicId, body.format)) throw new HttpError(400, "Upload your ID photo again.");
      const at = new Date().toISOString();
      const recordRef = db.collection("ageRecords").doc(uid);
      await db.runTransaction(async (tx) => {
        const record = await tx.get(recordRef);
        if (!record.exists) throw new HttpError(409, "Confirm your date of birth first.");
        // update() replaces the whole map, so nothing from an earlier decision lingers.
        tx.update(recordRef, {
          verification: {
            status: "pending", publicId: body.publicId, format: String(body.format).toLowerCase(), submittedAt: at,
            displayName: typeof profile.displayName === "string" ? profile.displayName : "",
            handle: typeof profile.handle === "string" ? profile.handle : "",
          },
        });
        tx.update(db.collection("users").doc(uid), { adultVerification: { status: "pending", submittedAt: at } });
      });
      return Response.json({ success: true });
    }

    throw new HttpError(400, "Unknown action.");
  });
}

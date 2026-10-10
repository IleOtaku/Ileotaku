import { getMessaging } from "firebase-admin/messaging";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

/** Self-only live push diagnostic. Caller can only trigger delivery to their own registered device. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const db = adminDb();
    const profile = await db.collection("users").doc(caller.uid).get();
    const tokens = profile.data()?.fcmTokens;
    if (!Array.isArray(tokens) || !tokens.length)
      throw new HttpError(400, "No registered push devices. Enable notifications on your device first.");
    const throttle = db.collection("pushDiagnostics").doc(caller.uid);
    const allowed = await db.runTransaction(async tx => {
      const previous = await tx.get(throttle);
      const last = Date.parse(String(previous.data()?.sentAt || ""));
      if (Number.isFinite(last) && Date.now() - last < 60_000) return false;
      tx.set(throttle, { sentAt: new Date().toISOString() });
      return true;
    });
    if (!allowed) throw new HttpError(429, "Wait one minute before sending another test.");
    const results = await Promise.all(tokens.slice(0, 5).map(async (token: unknown) => {
      if (typeof token !== "string") return { ok: false, reason: "invalid-token" };
      try {
        const messageId = await getMessaging().send({
          token, notification: { title: "ÍléOtaku test notification", body: "Push is reaching this device." },
          data: { url: "/notifications", type: "PUSH_TEST" },
          webpush: { notification: { icon: "/icons/icon-192.png" } },
        });
        return { ok: true, messageId };
      } catch (error) { return { ok: false, reason: String((error as { code?: string }).code || "send-failed") }; }
    }));
    return Response.json({ registeredDevices: tokens.length, attempted: results.length,
      acceptedByFcm: results.filter(x => x.ok).length, results,
      note: "FCM acceptance does not guarantee the OS displayed a notification. Confirm with the app closed." },
      { headers: { "Cache-Control": "no-store" } });
  });
}

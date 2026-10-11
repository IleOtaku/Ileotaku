import "server-only";
import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Private, deduplicated waitlist. No pretend success screen: a request only
 * succeeds after an actual Firestore write. Rate limits are keyed by a hash
 * of the request IP, never the raw IP address. No public read/write rules. */
export async function POST(request: Request) {
  return handle(async () => {
    const payload = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (payload.website) throw new HttpError(400, "Invalid form submission."); // bot honeypot
    if (payload.consent !== true) throw new HttpError(400, "Please agree to receive launch updates.");
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
    const id = createHash("sha256").update(email).digest("hex");
    const ip = (request.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim().slice(0, 128);
    const day = new Date().toISOString().slice(0, 10);
    const rateKey = createHash("sha256").update(ip + ":" + day).digest("hex");
    const db = adminDb();
    const subscriber = db.collection("launchWaitlist").doc(id);
    const limiter = db.collection("launchWaitlistRateLimits").doc(rateKey);
    const result = await db.runTransaction(async tx => {
      const [previous, rate] = await Promise.all([tx.get(subscriber), tx.get(limiter)]);
      if (previous.exists) return { joined: true, alreadyJoined: true };
      if ((rate.data()?.count ?? 0) >= 8) throw new HttpError(429, "Too many signups from this network. Try again tomorrow.");
      tx.create(subscriber, { email, list: "african-originals", consent: true, createdAt: FieldValue.serverTimestamp() });
      tx.set(limiter, { count: FieldValue.increment(1), day, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return { joined: true, alreadyJoined: false };
    });
    return Response.json({ success: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  });
}

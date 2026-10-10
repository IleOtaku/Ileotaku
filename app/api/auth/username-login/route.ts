import "server-only";
import { createHash } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const USERNAME = /^[a-z0-9_]{3,20}$/;
const INVALID = "Invalid username or password.";

/** Authenticate a username without revealing its account email to the browser.
 * Passwords are checked by Firebase Identity Toolkit, NOT by this app or Firestore. */
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const username = typeof body.username === "string" ? body.username.trim().replace(/^@/, "").toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!USERNAME.test(username) || !password || password.length > 1024)
      throw new HttpError(401, INVALID);

    const db = adminDb();
    // Small per-IP/handle attempt budget, enforced on the server and not writable in Firestore
    // client rules. Keeps bad actors from using our privileged lookup as a password oracle.
    const ip = (request.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim().slice(0, 100);
    const key = createHash("sha256").update(ip + ":" + username).digest("hex");
    const quotaRef = db.collection("usernameLoginAttempts").doc(key);
    await db.runTransaction(async tx => {
      const snap = await tx.get(quotaRef);
      const data = snap.data();
      const now = Date.now();
      const until = Number(data?.resetAt ?? 0);
      const count = until > now ? Number(data?.count ?? 0) : 0;
      if (count >= 12) throw new HttpError(429, "Too many login attempts. Try again later.");
      tx.set(quotaRef, { count: count + 1, resetAt: until > now ? until : now + 10 * 60 * 1000 });
    });

    const reservation = await db.collection("handles").doc(username).get();
    const uid = reservation.data()?.uid;
    if (!reservation.exists || typeof uid !== "string") throw new HttpError(401, INVALID);
    const record = await getAuth().getUser(uid).catch(() => null);
    if (!record?.email || record.disabled) throw new HttpError(401, INVALID);
    const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
    if (!apiKey) throw new HttpError(503, "Username login is temporarily unavailable.");

    const response = await fetch(
      "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + encodeURIComponent(apiKey),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: record.email, password, returnSecureToken: true }),
        cache: "no-store",
      }
    );
    if (!response.ok) throw new HttpError(401, INVALID);
    const signedIn = await response.json() as { localId?: string };
    if (signedIn.localId !== uid) throw new HttpError(401, INVALID);
    const token = await getAuth().createCustomToken(uid);
    return Response.json({ token }, { headers: { "Cache-Control": "no-store" } });
  });
}

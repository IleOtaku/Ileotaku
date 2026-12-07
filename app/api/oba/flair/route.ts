import { getAuth } from "firebase-admin/auth";
import { DEFAULT_FLAIR, obaActiveNow, validFlairChoice } from "@/lib/oba";
import { adminDb } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

/**
 * An Oba member picks their flair (name effect, aura, entrance, accent). Server-written so only
 * paying members can glow: the flair record's `until` is always copied from the member's own
 * obaUntil, never taken from the request.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const header = request.headers.get("authorization") ?? "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!idToken) return Response.json({ ok: false, message: "Sign in first." }, { status: 401 });
  const choice = validFlairChoice(body);
  if (!choice) return Response.json({ ok: false, message: "Pick a valid effect." }, { status: 400 });

  // Start Firebase Admin BEFORE verifying: on a fresh server instance getAuth() has no app yet,
  // and that failure used to come back as "Sign in again." no matter how often you signed in.
  const db = adminDb();
  let uid: string;
  try {
    uid = (await getAuth().verifyIdToken(idToken)).uid;
  } catch {
    return Response.json({ ok: false, message: "Sign in again." }, { status: 401 });
  }

  const user = (await db.collection("users").doc(uid).get()).data();
  if (!user || !obaActiveNow(user)) {
    return Response.json({ ok: false, message: "Flair is an Oba perk." }, { status: 403 });
  }
  const ref = db.collection("flair").doc(uid);
  const existing = (await ref.get()).data() ?? {};
  const record = {
    uid,
    until: user.obaUntil as string,
    name: existing.name ?? DEFAULT_FLAIR.name,
    aura: existing.aura ?? DEFAULT_FLAIR.aura,
    entrance: existing.entrance ?? DEFAULT_FLAIR.entrance,
    accent: existing.accent ?? DEFAULT_FLAIR.accent,
    ...choice,
    ...(typeof user.displayName === "string" ? { displayName: user.displayName } : {}),
    updatedAt: new Date().toISOString(),
  };
  await ref.set(record);
  return Response.json({ ok: true, flair: record });
}

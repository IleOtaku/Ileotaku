import { antiCheatGate, flagForgedBody } from "@/lib/server/antiCheat";
import { getAuth } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { DEFAULT_FLAIR, obaActiveNow, validFlairChoice } from "@/lib/oba";
import { PACK_SLOTS, SLOT_FIELD } from "@/lib/packs";
import { adminDb } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

/**
 * An Oba member picks their flair (name effect, aura, entrance, accent). Server-written so only
 * paying members can glow: the flair record's `until` is always copied from the member's own
 * obaUntil, never taken from the request. Picking a base effect for a slot takes off any pack item
 * worn in that slot (lib/packs.ts); other pack items stay on.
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

  const gate = await antiCheatGate(uid, "flair", "oba/flair");
  if (gate) return gate;
  // The flair window always comes from obaUntil; a request that sets its own is forged.
  await flagForgedBody(uid, body, "oba/flair");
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
  // Slots this choice fills drop their pack item; the rest keep theirs.
  const cleared = PACK_SLOTS.filter((slot) => choice[slot] !== undefined && existing[SLOT_FIELD[slot]] !== undefined);
  const packed = PACK_SLOTS.some((slot) => existing[SLOT_FIELD[slot]] !== undefined && !cleared.includes(slot));
  await ref.set({
    ...record,
    packed,
    ...Object.fromEntries(cleared.map((slot) => [SLOT_FIELD[slot], FieldValue.delete()])),
  }, { merge: true });
  const flair: Record<string, unknown> = { ...existing, ...record, packed };
  for (const slot of cleared) delete flair[SLOT_FIELD[slot]];
  return Response.json({ ok: true, flair });
}

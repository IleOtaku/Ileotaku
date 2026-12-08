import { guardRate } from "@/lib/server/antiCheat";
import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { loadPack, PACK_ID } from "@/lib/server/packs";
import { PACK_SLOTS, SLOT_FIELD, packItem, type PackSlot } from "@/lib/packs";

export const dynamic = "force-dynamic";

/**
 * Wear (or take off) a pack's items. Only packs the caller owns; owned packs keep working after
 * they leave the store and whether or not the owner still has Platinum. The item is copied into the
 * public flair/{uid} record so every client renders it from the one flair load.
 *   { packId: "christmas-2026", slot: "all" | "name" | "aura" | "entrance" }
 *   { packId: null, slot: ... }   take the pack item off that slot
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const body = (await request.json().catch(() => ({}))) as { packId?: unknown; slot?: unknown };
    await guardRate(caller.uid, "flair", "packs/equip");
    const slots: PackSlot[] = body.slot === "all" ? [...PACK_SLOTS] : PACK_SLOTS.includes(body.slot as PackSlot) ? [body.slot as PackSlot] : [];
    if (!slots.length) throw new HttpError(400, "Pick name, aura, entrance or all.");
    const packId = body.packId === null ? null : typeof body.packId === "string" && PACK_ID.test(body.packId) ? body.packId : undefined;
    if (packId === undefined) throw new HttpError(400, "Invalid pack.");

    const db = adminDb();
    const flairRef = db.collection("flair").doc(caller.uid);
    const record = await db.runTransaction(async (tx) => {
      const [flairSnap, ownedSnap] = await Promise.all([
        tx.get(flairRef),
        packId ? tx.get(db.collection("users").doc(caller.uid).collection("packs").doc(packId)) : Promise.resolve(null),
      ]);
      const pack = packId ? await loadPack(db, packId, tx) : null;
      if (packId && (!ownedSnap?.exists || !pack)) throw new HttpError(403, "You don't own this pack.");
      if (pack && !pack.official && pack.status !== "approved" && pack.status !== "delisted") {
        throw new HttpError(403, "This pack has been withdrawn.");
      }
      const existing = flairSnap.data() ?? {};
      const next: Record<string, unknown> = { ...existing };
      const patch: Record<string, unknown> = { uid: caller.uid, updatedAt: new Date().toISOString() };
      if (typeof caller.profile.displayName === "string") patch.displayName = caller.profile.displayName;
      for (const slot of slots) {
        const field = SLOT_FIELD[slot];
        if (pack) {
          next[field] = patch[field] = packItem(pack, slot);
        } else {
          delete next[field];
          patch[field] = FieldValue.delete();
        }
      }
      patch.packed = PACK_SLOTS.some((s) => next[SLOT_FIELD[s]] !== undefined);
      tx.set(flairRef, patch, { merge: true });
      const out: Record<string, unknown> = { ...next, uid: caller.uid, packed: patch.packed };
      if (patch.displayName) out.displayName = patch.displayName;
      return out;
    });
    return Response.json({ success: true, flair: record });
  });
}

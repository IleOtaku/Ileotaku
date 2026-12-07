import type { DocumentData, Firestore, Transaction } from "firebase-admin/firestore";
import { officialPack, wellFormedItems, type FlairPack } from "@/lib/packs";

export const PACK_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A creator pack document as a FlairPack (official: false, always). */
export function creatorPackFrom(id: string, data: DocumentData | undefined): FlairPack | null {
  if (!data || typeof data.creatorUid !== "string" || !wellFormedItems(data.items)) return null;
  return {
    id,
    name: String(data.name ?? "Pack"),
    tagline: String(data.tagline ?? ""),
    official: false,
    priceCoins: Number(data.priceCoins),
    accent: String(data.accent ?? "#d4a843"),
    items: data.items,
    creatorUid: data.creatorUid,
    creatorName: typeof data.creatorName === "string" ? data.creatorName : undefined,
    status: data.status,
    sales: typeof data.sales === "number" ? data.sales : 0,
  };
}

/** An official pack from code, else the creator pack document (read inside `tx` when given). */
export async function loadPack(db: Firestore, packId: string, tx?: Transaction): Promise<FlairPack | null> {
  const official = officialPack(packId);
  if (official) return official;
  if (!PACK_ID.test(packId)) return null;
  const ref = db.collection("flairPacks").doc(packId);
  const snap = tx ? await tx.get(ref) : await ref.get();
  return snap.exists ? creatorPackFrom(snap.id, snap.data()) : null;
}

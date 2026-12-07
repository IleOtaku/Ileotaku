import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, type Unsubscribe } from "firebase/firestore";
import { auth, db } from "./firebase";
import type { GiftContext, GiftStamp } from "./gifts";

export interface SendGiftInput {
  toUid: string;
  giftId: string;
  quantity: number;
  context: GiftContext;
  note?: string;
  anonymous?: boolean;
}

export type SendGiftResult =
  | { ok: true; gifterLevel?: number }
  | { ok: false; message: string; insufficient?: boolean };

/** Sends a gift through app/api/gifts/send. One clientId per press, so a retried request (flaky
 * network, double tap) can never charge twice. */
export async function sendGift(input: SendGiftInput): Promise<SendGiftResult> {
  const user = auth.currentUser;
  if (!user) return { ok: false, message: "Sign in to send gifts." };
  const clientId = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, "");
  const body = JSON.stringify({ ...input, clientId });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch("/api/gifts/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
        body,
      });
      const data = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string; insufficient?: boolean; gifterLevel?: number };
      if (res.ok && data.success) return { ok: true, gifterLevel: data.gifterLevel };
      return { ok: false, message: data.message ?? "Couldn't send the gift.", insufficient: data.insufficient };
    } catch {
      if (attempt === 1) return { ok: false, message: "No connection. Your coins weren't spent; try again." };
    }
  }
  return { ok: false, message: "Couldn't send the gift." };
}

export interface GiftStats {
  receivedCoins?: number;
  receivedCount?: number;
  sentCoins?: number;
  sentCount?: number;
  gifterLevel?: number;
  byGift?: Record<string, number>;
}

export interface GiftSupporter {
  id: string;
  uid: string | null;
  displayName: string;
  photoURL: string | null;
  anonymous: boolean;
  coins: number;
  gifterLevel: number;
}

export function subscribeGiftStats(uid: string, cb: (stats: GiftStats | null) => void): Unsubscribe {
  return onSnapshot(doc(db, "giftStats", uid), (s) => cb(s.exists() ? (s.data() as GiftStats) : null), () => cb(null));
}

export async function topSupporters(uid: string, take = 10): Promise<GiftSupporter[]> {
  const snap = await getDocs(query(collection(db, "giftStats", uid, "supporters"), orderBy("coins", "desc"), limit(take)));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GiftSupporter, "id">) }));
}

export type { GiftStamp };

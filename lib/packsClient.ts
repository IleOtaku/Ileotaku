"use client";

import { auth } from "./firebase";
import { putFlair } from "./flairClient";
import type { FlairRecord } from "./oba";
import type { CreatorPackDraft, PackSlot } from "./packs";

type Result<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; message: string };

async function call<T>(url: string, body: unknown): Promise<Result<T>> {
  const user = auth.currentUser;
  if (!user) return { ok: false, message: "Sign in first." };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || data.success === false) return { ok: false, message: typeof data.message === "string" ? data.message : "Something went wrong." };
    return { ok: true, ...(data as T) };
  } catch {
    return { ok: false, message: "No connection. Try again." };
  }
}

export function buyPack(packId: string) {
  return call<{ edition?: number; alreadyOwned?: boolean; balance?: number }>("/api/packs/buy", { packId });
}

/** Wear a pack (or take it off with packId null). Updates everyone's view of you locally at once. */
export async function equipPack(packId: string | null, slot: PackSlot | "all") {
  const result = await call<{ flair?: FlairRecord }>("/api/packs/equip", { packId, slot });
  if (result.ok && result.flair) putFlair(result.flair);
  return result;
}

export function submitPack(draft: CreatorPackDraft) {
  return call<{ packId: string }>("/api/packs/submit", draft);
}

export function reviewPack(packId: string, action: "approve" | "reject" | "delist" | "relist" | "price", extra: { reason?: string; priceCoins?: number } = {}) {
  return call("/api/admin/packs", { packId, action, ...extra });
}

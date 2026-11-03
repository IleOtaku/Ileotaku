import { auth } from "@/lib/firebase";
import type { CoverStyleId } from "@/types";

export interface CosmeticPurchaseResult {
  success: boolean;
  alreadyOwned?: boolean;
  balance?: number;
  message?: string;
}

/** Purchases a server-priced profile cover cosmetic using Phantom Coins only. */
export async function purchaseCoverStyle(styleId: CoverStyleId): Promise<CosmeticPurchaseResult> {
  const user = auth.currentUser;
  if (!user) return { success: false, message: "Please sign in." };
  try {
    const token = await user.getIdToken();
    const response = await fetch("/api/coins/store", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ item: "cover_style", styleId }),
    });
    const result = await response.json() as CosmeticPurchaseResult;
    return response.ok ? result : { success: false, message: result.message ?? "Couldn't purchase this cover." };
  } catch {
    return { success: false, message: "Couldn't complete this purchase. Please try again." };
  }
}

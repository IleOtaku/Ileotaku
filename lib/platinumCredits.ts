"use client";

import { doc, getDoc } from "firebase/firestore";
import { useCallback, useEffect, useState } from "react";
import { db } from "./firebase";
import { PLATINUM_MONTHLY_CREDITS, periodKeyOf } from "./earningsConfig";
import type { UserProfile } from "@/types";
import { OBA_MONTHLY_CREDITS, obaActiveNow } from "./oba";

/** A paying Platinum member right now (founders/admins have complimentary, unlimited Platinum). */
export function hasPaidPlatinum(profile: Pick<UserProfile, "isPlatinum" | "platinumUntil" | "isFounder" | "isAdmin" | "platinumViaPass"> | null | undefined): boolean {
  // A referral-roulette pass is Platinum features only: no credits.
  if (!profile?.isPlatinum || profile.isFounder || profile.isAdmin || profile.platinumViaPass) return false;
  const until = profile.platinumUntil ? Date.parse(profile.platinumUntil) : NaN;
  return Number.isFinite(until) && until > Date.now();
}

export interface PlatinumCredits {
  allowance: number;
  used: number;
  left: number;
}

/** This month's Platinum credits for `uid` (written only by the server; readable by the owner). */
export async function getPlatinumCredits(uid: string, allowance: number = PLATINUM_MONTHLY_CREDITS): Promise<PlatinumCredits> {
  try {
    const snap = await getDoc(doc(db, "platinumCredits", `${uid}_${periodKeyOf(new Date())}`));
    const data = snap.data();
    // The server lifts a month's allowance to the member's tier on their next unlock (Oba: 1,000).
    const total = Math.max(typeof data?.allowance === "number" && data.allowance > 0 ? data.allowance : 0, allowance);
    const used = typeof data?.used === "number" && data.used > 0 ? data.used : 0;
    return { allowance: total, used, left: Math.max(0, total - used) };
  } catch {
    return { allowance, used: 0, left: allowance };
  }
}

/** Credits for the signed-in paying member (null for everyone else), with a refresh after unlocks. */
export function usePlatinumCredits(profile: (Pick<UserProfile, "uid" | "isPlatinum" | "platinumUntil" | "isFounder" | "isAdmin" | "obaUntil" | "platinumViaPass">) | null | undefined) {
  const paid = hasPaidPlatinum(profile);
  const uid = profile?.uid;
  const obaUntil = profile?.obaUntil;
  const [credits, setCredits] = useState<PlatinumCredits | null>(null);
  const refresh = useCallback(() => {
    if (!paid || !uid) return;
    void getPlatinumCredits(uid, obaActiveNow({ obaUntil }) ? OBA_MONTHLY_CREDITS : PLATINUM_MONTHLY_CREDITS).then(setCredits);
  }, [paid, uid, obaUntil]);
  useEffect(() => {
    if (!paid || !uid) return;
    let cancelled = false;
    void getPlatinumCredits(uid, obaActiveNow({ obaUntil }) ? OBA_MONTHLY_CREDITS : PLATINUM_MONTHLY_CREDITS).then((c) => !cancelled && setCredits(c));
    return () => {
      cancelled = true;
    };
  }, [paid, uid, obaUntil]);
  return { credits: paid ? credits : null, refresh, setCredits };
}

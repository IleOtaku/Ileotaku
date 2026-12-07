"use client";

import { doc, getDoc } from "firebase/firestore";
import { useCallback, useEffect, useState } from "react";
import { db } from "./firebase";
import { PLATINUM_MONTHLY_CREDITS, periodKeyOf } from "./earningsConfig";
import type { UserProfile } from "@/types";

/** A paying Platinum member right now (founders/admins have complimentary, unlimited Platinum). */
export function hasPaidPlatinum(profile: Pick<UserProfile, "isPlatinum" | "platinumUntil" | "isFounder" | "isAdmin"> | null | undefined): boolean {
  if (!profile?.isPlatinum || profile.isFounder || profile.isAdmin) return false;
  const until = profile.platinumUntil ? Date.parse(profile.platinumUntil) : NaN;
  return Number.isFinite(until) && until > Date.now();
}

export interface PlatinumCredits {
  allowance: number;
  used: number;
  left: number;
}

/** This month's Platinum credits for `uid` (written only by the server; readable by the owner). */
export async function getPlatinumCredits(uid: string): Promise<PlatinumCredits> {
  const allowance = PLATINUM_MONTHLY_CREDITS;
  try {
    const snap = await getDoc(doc(db, "platinumCredits", `${uid}_${periodKeyOf(new Date())}`));
    const data = snap.data();
    const total = typeof data?.allowance === "number" && data.allowance > 0 ? data.allowance : allowance;
    const used = typeof data?.used === "number" && data.used > 0 ? data.used : 0;
    return { allowance: total, used, left: Math.max(0, total - used) };
  } catch {
    return { allowance, used: 0, left: allowance };
  }
}

/** Credits for the signed-in paying member (null for everyone else), with a refresh after unlocks. */
export function usePlatinumCredits(profile: (Pick<UserProfile, "uid" | "isPlatinum" | "platinumUntil" | "isFounder" | "isAdmin">) | null | undefined) {
  const paid = hasPaidPlatinum(profile);
  const uid = profile?.uid;
  const [credits, setCredits] = useState<PlatinumCredits | null>(null);
  const refresh = useCallback(() => {
    if (!paid || !uid) return;
    void getPlatinumCredits(uid).then(setCredits);
  }, [paid, uid]);
  useEffect(() => {
    if (!paid || !uid) return;
    let cancelled = false;
    void getPlatinumCredits(uid).then((c) => !cancelled && setCredits(c));
    return () => {
      cancelled = true;
    };
  }, [paid, uid]);
  return { credits: paid ? credits : null, refresh, setCredits };
}

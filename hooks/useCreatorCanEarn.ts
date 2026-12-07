"use client";

import { useEffect, useState } from "react";
import { getUserProfile } from "@/lib/firestore";
import { monetizationActive } from "@/lib/monetization";

/** Whether each creator can receive tips (monetisation on), looked up once per creator per session.
 * Display only: the tip route checks the server's own record. */
const cache = new Map<string, Promise<boolean>>();
export function creatorCanEarn(uid: string): Promise<boolean> {
  let p = cache.get(uid);
  if (!p) {
    p = getUserProfile(uid).then((a) => monetizationActive(a)).catch(() => false);
    cache.set(uid, p);
  }
  return p;
}

export function useCreatorCanEarn(uid: string | null | undefined): boolean {
  const [known, setKnown] = useState<{ uid: string; ok: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    if (uid) void creatorCanEarn(uid).then((ok) => active && setKnown({ uid, ok }));
    return () => { active = false; };
  }, [uid]);
  return !!uid && known?.uid === uid && known.ok;
}

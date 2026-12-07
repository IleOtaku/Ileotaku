"use client";

import { useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useFlair } from "@/lib/flairClient";
import { ObaCrown } from "./FlairName";
import { playEntrance } from "./ObaFx";

/**
 * Put on a profile header: when the profile belongs to an Oba member, shows the crown; when it has
 * an entrance (Oba or a pack's), plays it the first time this session someone opens it (never for the member themself,
 * who can preview it in the members hub instead).
 */
export default function ObaPresence({ uid, name, photoURL }: { uid: string; name: string; photoURL?: string | null }) {
  const flair = useFlair(uid);
  const { user } = useAuth();
  const viewer = user?.uid;
  useEffect(() => {
    if (!flair?.entranceOn || viewer === uid) return;
    const t = setTimeout(() => playEntrance(flair, name, photoURL), 350);
    return () => clearTimeout(t);
  }, [flair, viewer, uid, name, photoURL]);
  if (!flair?.oba) return null;
  return <ObaCrown className="h-5 w-5" />;
}

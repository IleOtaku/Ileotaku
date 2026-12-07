"use client";

import { useEffect } from "react";
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { create } from "zustand";
import { auth, db } from "./firebase";
import { DEFAULT_FLAIR, type FlairRecord } from "./oba";

/**
 * Every active Oba member's flair, loaded once per session with a single query, so any Avatar or
 * name anywhere can render its effect synchronously with no per-user reads. Oba is a small, paying
 * group; 1,000 records is a few dozen KB.
 */
interface FlairState {
  map: Record<string, FlairRecord>;
  put: (record: FlairRecord) => void;
  load: (records: FlairRecord[]) => void;
}

const useFlairStore = create<FlairState>((set) => ({
  map: {},
  put: (record) => set((s) => ({ map: { ...s.map, [record.uid]: { ...DEFAULT_FLAIR, ...record } } })),
  load: (records) => set(() => ({
    map: Object.fromEntries(records.map((r) => [r.uid, { ...DEFAULT_FLAIR, ...r }])),
  })),
}));

let loading: Promise<void> | null = null;

/** Load (or reload) all active flair. Safe to call many times. */
export function loadFlair(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = getDocs(query(collection(db, "flair"), where("until", ">", new Date().toISOString()), limit(1000)))
    .then((snap) => useFlairStore.getState().load(snap.docs.map((d) => ({ ...(d.data() as FlairRecord), uid: d.id }))))
    .catch(() => { loading = null; });
  return loading;
}

/** This uid's active flair, or null. */
export function useFlair(uid: string | null | undefined): FlairRecord | null {
  useEffect(() => { void loadFlair(); }, []);
  return useFlairStore((s) => (uid ? s.map[uid] ?? null : null));
}

/** Non-hook read, for event handlers (live comments, entrances). */
export function flairOf(uid: string | null | undefined): FlairRecord | null {
  return uid ? useFlairStore.getState().map[uid] ?? null : null;
}

export type SaveFlairResult = { ok: true; flair: FlairRecord } | { ok: false; message: string };

/** An Oba member saves their effects (app/api/oba/flair). */
export async function saveFlair(choice: Partial<Pick<FlairRecord, "name" | "aura" | "entrance" | "accent">>): Promise<SaveFlairResult> {
  const user = auth.currentUser;
  if (!user) return { ok: false, message: "Sign in first." };
  try {
    const res = await fetch("/api/oba/flair", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify(choice),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; flair?: FlairRecord };
    if (!res.ok || !data.ok || !data.flair) return { ok: false, message: data.message ?? "Couldn't save your flair." };
    useFlairStore.getState().put(data.flair);
    return { ok: true, flair: data.flair };
  } catch {
    return { ok: false, message: "No connection. Try again." };
  }
}

"use client";
/**
 * ÍléOtaku Screen: Continue Watching and My List.
 *
 * Signed-in viewers keep both in Firestore (users/{uid}/animationProgress, users/{uid}/animationList)
 * so they follow the account across devices; signed-out viewers keep them in this browser.
 */
import { useEffect, useState } from "react";
import { collection, deleteDoc, doc, limit, onSnapshot, orderBy, query, setDoc } from "firebase/firestore";
import { db } from "./firebase";

export interface EpisodeMark {
  /** Position and duration in seconds; `done` once the viewer reached the credits. */
  p: number;
  d: number;
  done?: boolean;
  at: number;
}
export interface SeriesProgress {
  seriesId: string;
  episodeId: string;
  episodeNumber: number;
  position: number;
  duration: number;
  updatedAt: number;
  episodes: Record<string, EpisodeMark>;
}
export interface ScreenLibrary {
  progress: Record<string, SeriesProgress>;
  list: Record<string, number>;
  ready: boolean;
}

const LOCAL_KEY = "ileotaku-screen-v1";
const LOCAL_EVENT = "ileotaku-screen-change";

function readLocal(): { progress: Record<string, SeriesProgress>; list: Record<string, number> } {
  if (typeof window === "undefined") return { progress: {}, list: {} };
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}");
    return { progress: parsed.progress ?? {}, list: parsed.list ?? {} };
  } catch {
    return { progress: {}, list: {} };
  }
}
function writeLocal(next: { progress: Record<string, SeriesProgress>; list: Record<string, number> }) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(LOCAL_EVENT));
  } catch {
    /* storage full or blocked: progress just isn't remembered */
  }
}

/** Counts as watched once the viewer is in the end credits, or within the last 8%. */
export function isFinished(position: number, duration: number, creditsStart?: number): boolean {
  if (!duration) return false;
  if (creditsStart && creditsStart > 0 && position >= creditsStart) return true;
  return position / duration >= 0.92;
}

export function useScreenLibrary(uid: string | null | undefined): ScreenLibrary {
  const [state, setState] = useState<ScreenLibrary>({ progress: {}, list: {}, ready: false });

  useEffect(() => {
    if (uid === undefined) return;
    if (!uid) {
      const sync = () => setState({ ...readLocal(), ready: true });
      sync();
      window.addEventListener(LOCAL_EVENT, sync);
      window.addEventListener("storage", sync);
      return () => {
        window.removeEventListener(LOCAL_EVENT, sync);
        window.removeEventListener("storage", sync);
      };
    }
    let progressReady = false;
    let listReady = false;
    const stopProgress = onSnapshot(
      query(collection(db, "users", uid, "animationProgress"), orderBy("updatedAt", "desc"), limit(60)),
      (snap) => {
        progressReady = true;
        const progress: Record<string, SeriesProgress> = {};
        snap.docs.forEach((d) => { progress[d.id] = d.data() as SeriesProgress; });
        setState((s) => ({ ...s, progress, ready: progressReady && listReady }));
      },
      () => { progressReady = true; setState((s) => ({ ...s, ready: listReady })); },
    );
    const stopList = onSnapshot(
      query(collection(db, "users", uid, "animationList"), limit(200)),
      (snap) => {
        listReady = true;
        const list: Record<string, number> = {};
        snap.docs.forEach((d) => { list[d.id] = Number(d.data().addedAt) || 0; });
        setState((s) => ({ ...s, list, ready: progressReady && listReady }));
      },
      () => { listReady = true; setState((s) => ({ ...s, ready: progressReady })); },
    );
    return () => { stopProgress(); stopList(); };
  }, [uid]);

  return state;
}

export async function saveEpisodeProgress(
  uid: string | null,
  input: { seriesId: string; episodeId: string; episodeNumber: number; position: number; duration: number; creditsStart?: number },
): Promise<void> {
  const position = Math.max(0, Math.round(input.position));
  const duration = Math.max(0, Math.round(input.duration));
  const at = Date.now();
  const mark: EpisodeMark = { p: position, d: duration, at, ...(isFinished(position, duration, input.creditsStart) ? { done: true } : {}) };
  const head = {
    seriesId: input.seriesId,
    episodeId: input.episodeId,
    episodeNumber: input.episodeNumber,
    position,
    duration,
    updatedAt: at,
  };
  if (!uid) {
    const local = readLocal();
    const prev = local.progress[input.seriesId];
    local.progress[input.seriesId] = { ...head, episodes: { ...(prev?.episodes ?? {}), [input.episodeId]: mark } };
    // Keep the most recent 60 series.
    const keep = Object.values(local.progress).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 60);
    local.progress = Object.fromEntries(keep.map((p) => [p.seriesId, p]));
    writeLocal(local);
    return;
  }
  await setDoc(doc(db, "users", uid, "animationProgress", input.seriesId), { ...head, episodes: { [input.episodeId]: mark } }, { merge: true });
}

export async function setInMyList(uid: string | null, seriesId: string, inList: boolean): Promise<void> {
  if (!uid) {
    const local = readLocal();
    if (inList) local.list[seriesId] = Date.now();
    else delete local.list[seriesId];
    writeLocal(local);
    return;
  }
  const ref = doc(db, "users", uid, "animationList", seriesId);
  if (inList) await setDoc(ref, { addedAt: Date.now() });
  else await deleteDoc(ref);
}

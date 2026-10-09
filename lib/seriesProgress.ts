/**
 * Missing Features sprint — Part 12: per-series completion tracking, at
 * `users/{uid}/seriesProgress/{workId}`. Separate from the flat `chaptersRead` lifetime counter
 * (that one is cross-series, this one is "how far into THIS series specifically").
 */
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "./firebase";
import { logError } from "./errorLogger";
import { auth } from "./firebase";
import type { SeriesProgress } from "@/types";

function progressDoc(uid: string, workId: string) {
  return doc(db, "users", uid, "seriesProgress", workId);
}

export async function getSeriesProgress(uid: string, workId: string): Promise<SeriesProgress | null> {
  try {
    const snap = await getDoc(progressDoc(uid, workId));
    return snap.exists() ? (snap.data() as SeriesProgress) : null;
  } catch {
    return null;
  }
}

/** Batch check for the Library tab's "✓ Completed" badges — one read per work, in parallel. */
export async function getCompletedSeriesIds(uid: string, workIds: string[]): Promise<Set<string>> {
  const results = await Promise.all(
    workIds.map(async (id) => {
      const progress = await getSeriesProgress(uid, id);
      return progress?.completed ? id : null;
    })
  );
  return new Set(results.filter((id): id is string => id !== null));
}

/**
 * Call after every chapter a reader opens for `workId`. Bumps this series' own chaptersRead
 * counter and, the FIRST time it reaches `chapterCount`, marks it completed and awards a one-time
 * 10-coin bonus. Returns the up-to-date progress plus whether THIS call is what just completed it
 * (so the caller only shows the celebratory modal once, not on every subsequent chapter re-read).
 */
export async function recordSeriesChapterProgress(
  uid: string,
  workId: string,
  chaptersReadSoFar: number,
  chapterCount: number
): Promise<{ progress: SeriesProgress; justCompleted: boolean }> {
  try {
    const existing = await getSeriesProgress(uid, workId);
    const alreadyCompleted = existing?.completed ?? false;
    const chaptersRead = Math.max(existing?.chaptersRead ?? 0, chaptersReadSoFar);
    const justCompleted = !alreadyCompleted && chapterCount > 0 && chaptersRead >= chapterCount;

    const progress: SeriesProgress = {
      chaptersRead,
      completed: alreadyCompleted || justCompleted,
      ...(alreadyCompleted ? { completedAt: existing!.completedAt } : justCompleted ? { completedAt: new Date().toISOString() } : {}),
    };
    await setDoc(progressDoc(uid, workId), progress, { merge: true });

    // Repeat the idempotent server settlement on future reads, so a transient
    // network failure on the completion day does not permanently lose the bonus.
    if (progress.completed) {
      const current = auth.currentUser;
      if (current?.uid === uid) {
        const token = await current.getIdToken();
        await fetch("/api/coins/reading-reward", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ action: "series_completion", workId }),
        }).catch(() => {});
      }
    }

    return { progress, justCompleted };
  } catch (error) {
    await logError(error, { operation: "seriesProgress.recordSeriesChapterProgress", uid, workId });
    return { progress: { chaptersRead: chaptersReadSoFar, completed: false }, justCompleted: false };
  }
}

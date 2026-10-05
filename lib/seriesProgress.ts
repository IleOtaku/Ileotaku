/**
 * Missing Features sprint — Part 12: per-series completion tracking, at
 * `users/{uid}/seriesProgress/{workId}`. Separate from the flat `chaptersRead` lifetime counter
 * (that one is cross-series, this one is "how far into THIS series specifically").
 */
import { addDoc, collection, doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "./firebase";
import { logError } from "./errorLogger";
import { getUserProfile, updateUserPrefs } from "./firestore";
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

const COMPLETION_BONUS = 10;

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

    if (justCompleted) {
      const profile = await getUserProfile(uid);
      const balanceAfter = (profile?.coins ?? 0) + COMPLETION_BONUS;
      await updateUserPrefs(uid, { coins: balanceAfter });
      await addDoc(collection(db, "users", uid, "transactions"), {
        userId: uid,
        type: "reward",
        amount: COMPLETION_BONUS,
        balanceAfter,
        description: "Completed a series",
        category: "streak",
        relatedMangaId: workId,
        createdAt: new Date().toISOString(),
      });
    }

    return { progress, justCompleted };
  } catch (error) {
    await logError(error, { operation: "seriesProgress.recordSeriesChapterProgress", uid, workId });
    return { progress: { chaptersRead: chaptersReadSoFar, completed: false }, justCompleted: false };
  }
}

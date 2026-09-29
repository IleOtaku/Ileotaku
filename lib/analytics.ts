/**
 * Missing Features sprint — Part 3: real creator analytics. Everything here is written by
 * ordinary signed-in readers as they read/unlock/follow (same "any authenticated actor can bump a
 * counter on someone else's content" pattern this app already uses for totalReads/likes/etc.), and
 * read back only by the creator's own dashboard. Kept in its own top-level `analytics` collection
 * — keyed by workId — rather than nested under `series/{workId}` so its security rule (owner-only
 * read, anyone-authenticated write) stays separate from the series document's own, more permissive
 * rule.
 */
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  increment,
  orderBy,
  query,
  setDoc,
  where,
} from "firebase/firestore";
import { db } from "./firebase";
import { logError } from "./errorLogger";

const ANALYTICS = "analytics";

function dateKey(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/** Fire-and-forget — called alongside incrementSeriesReads so every existing "a chapter was
 * opened" call site feeds the Reads Over Time chart with no extra wiring. */
export async function bumpDailyReads(workId: string): Promise<void> {
  try {
    await setDoc(doc(db, ANALYTICS, workId, "daily", dateKey()), { date: dateKey(), reads: increment(1) }, { merge: true });
  } catch (error) {
    await logError(error, { operation: "analytics.bumpDailyReads", workId });
  }
}

export interface DailyReadPoint {
  date: string;
  reads: number;
}

/** Daily read counts oldest-first. `days: null` returns the whole history (bounded implicitly by
 * how long the series has existed, so no explicit cap is needed). */
export async function getDailyReads(workId: string, days: number | null): Promise<DailyReadPoint[]> {
  try {
    const col = collection(db, ANALYTICS, workId, "daily");
    const q =
      days === null
        ? query(col, orderBy(documentId()))
        : query(col, where(documentId(), ">=", dateKey(new Date(Date.now() - (days - 1) * 86_400_000))), orderBy(documentId()));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ date: d.id, reads: d.data().reads ?? 0 }));
  } catch (error) {
    await logError(error, { operation: "analytics.getDailyReads", workId });
    return [];
  }
}

/** Sums several series' daily reads into one combined series — "All series" view of the chart. */
export function mergeDailyReads(series: DailyReadPoint[][]): DailyReadPoint[] {
  const byDate = new Map<string, number>();
  for (const points of series) {
    for (const p of points) byDate.set(p.date, (byDate.get(p.date) ?? 0) + p.reads);
  }
  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, reads]) => ({ date, reads }));
}

/** One reader reaching the end of one chapter — idempotent per uid (a reread doesn't inflate the
 * completion count). Called from the reader at ~90% scroll / last page. */
export async function recordChapterCompletion(workId: string, chapterId: string, uid: string): Promise<void> {
  try {
    await setDoc(
      doc(db, ANALYTICS, workId, "chapters", chapterId, "completions", uid),
      { uid, completedAt: new Date().toISOString() },
      { merge: true }
    );
  } catch (error) {
    await logError(error, { operation: "analytics.recordChapterCompletion", workId, chapterId, uid });
  }
}

export async function getChapterCompletionCount(workId: string, chapterId: string): Promise<number> {
  try {
    const snap = await getDocs(collection(db, ANALYTICS, workId, "chapters", chapterId, "completions"));
    return snap.size;
  } catch {
    return 0;
  }
}

/** Completion counts for every chapter of one series in a single pass — the Chapter Performance
 * table needs one per row, and fetching them in parallel beats a table that resolves row by row. */
export async function getCompletionCountsForChapters(workId: string, chapterIds: string[]): Promise<Record<string, number>> {
  const entries = await Promise.all(chapterIds.map(async (id) => [id, await getChapterCompletionCount(workId, id)] as const));
  return Object.fromEntries(entries);
}

/** Fire-and-forget — bumped from both coin-unlock paths (lib/contentLocking.ts and
 * lib/payments.ts) so the Chapter Performance table's "Coin Unlocks" column has real data without
 * a cross-user transaction scan the client isn't allowed to run. */
export async function bumpChapterUnlockCount(workId: string, chapterId: string): Promise<void> {
  try {
    await setDoc(doc(db, ANALYTICS, workId, "chapters", chapterId), { unlockCount: increment(1) }, { merge: true });
  } catch (error) {
    await logError(error, { operation: "analytics.bumpChapterUnlockCount", workId, chapterId });
  }
}

/** Followers gained in the current calendar month vs the previous one — reads
 * users/{uid}/followerEvents, the append-only log followUser() (lib/social.ts) writes alongside
 * the plain followers array. */
export async function getFollowerGainStats(uid: string): Promise<{ thisMonth: number; lastMonth: number }> {
  try {
    const snap = await getDocs(collection(db, "users", uid, "followerEvents"));
    const now = new Date();
    const thisMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonthKey = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}`;
    let thisMonth = 0;
    let lastMonth = 0;
    snap.docs.forEach((d) => {
      const followedAt: string | undefined = d.data().followedAt;
      if (!followedAt) return;
      if (followedAt.startsWith(thisMonthKey)) thisMonth += 1;
      else if (followedAt.startsWith(lastMonthKey)) lastMonth += 1;
    });
    return { thisMonth, lastMonth };
  } catch (error) {
    await logError(error, { operation: "analytics.getFollowerGainStats", uid });
    return { thisMonth: 0, lastMonth: 0 };
  }
}

export async function getChapterUnlockCounts(workId: string, chapterIds: string[]): Promise<Record<string, number>> {
  const entries = await Promise.all(
    chapterIds.map(async (id) => {
      try {
        const snap = await getDoc(doc(db, ANALYTICS, workId, "chapters", id));
        return [id, snap.data()?.unlockCount ?? 0] as const;
      } catch {
        return [id, 0] as const;
      }
    })
  );
  return Object.fromEntries(entries);
}

/**
 * Missing Features sprint — Part 7: reading challenges and goals. Personal challenges live at
 * `challenges/{uid}/entries/{challengeId}` (one user, several challenge types at once — a monthly
 * one plus a custom one, say); a platform-wide one an admin creates lives at
 * `communityChallenges/{id}` with its own `participants/{uid}` subcollection powering the
 * leaderboard, kept separate so a community challenge's very different read pattern (everyone
 * reads the same doc; only admins write it) never shares a security rule with personal challenges.
 */
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  setDoc,
  where,
} from "firebase/firestore";
import { db } from "./firebase";
import { logError } from "./errorLogger";
import { getUserProfile } from "./firestore";
import { auth } from "./firebase";
import type { ReadingChallenge } from "@/types";

const CHALLENGES = "challenges";
const COMMUNITY = "communityChallenges";

function periodKey(d = new Date()): string {
  return d.toLocaleString("en-US", { month: "long", year: "numeric" });
}

function entryDoc(uid: string, challengeId: string) {
  return doc(db, CHALLENGES, uid, "entries", challengeId);
}

/**
 * Idempotent — a no-op once this month's challenge already exists at the right size. Call whenever
 * the profile that needs it is loaded (home feed, profile Reading Goals section); cheap enough
 * (one read, one write only on the 1st) to not need a scheduled job.
 *
 * Audit fix (master sprint Part E): this used to bail outright whenever the document existed. The
 * caller (SiteChrome) fires it as soon as a uid is known, which is BEFORE the profile has loaded
 * — so `isPlatinum` was false on that first pass and a Platinum member got silently locked into
 * the free 20-chapter / 50-coin target for the rest of the month, with no way to correct it.
 * An existing challenge is now upgraded in place once Platinum is actually known, preserving
 * whatever progress has already been made.
 */
export async function ensureMonthlyChallenge(uid: string, isPlatinum: boolean): Promise<void> {
  const id = `monthly_${new Date().toISOString().slice(0, 7)}`;
  try {
    const ref = entryDoc(uid, id);
    const snap = await getDoc(ref);
    const target = isPlatinum ? 50 : 20;
    const reward = isPlatinum ? 200 : 50;

    if (snap.exists()) {
      const existing = snap.data() as ReadingChallenge;
      // Only ever upgrade. Never shrink a target mid-month (a lapsed Platinum member keeps the
      // bigger goal they've been working toward) and never touch a completed one.
      if (!existing.completed && target > existing.target) {
        await setDoc(ref, { target, reward }, { merge: true });
      }
      return;
    }

    await setDoc(ref, {
      id,
      uid,
      type: "monthly_chapters",
      target,
      current: 0,
      period: periodKey(),
      reward,
      completed: false,
      createdAt: new Date().toISOString(),
    } satisfies ReadingChallenge);
  } catch (error) {
    await logError(error, { operation: "challenges.ensureMonthlyChallenge", uid });
  }
}

/** Bumps every not-yet-completed monthly challenge's progress by one chapter, awarding milestone
 * coins (5/10/20/50 chapters) and the completion bonus the moment `target` is reached. Called
 * alongside the existing chaptersRead bump in both readers. */
export async function recordChapterForChallenge(uid: string): Promise<void> {
  try {
    const id = `monthly_${new Date().toISOString().slice(0, 7)}`;
    const ref = entryDoc(uid, id);
    let snap = await getDoc(ref);
    if (!snap.exists()) {
      // Audit fix (master sprint Part E): this used to return silently, so a deep link straight
      // into a reader — which can out-race SiteChrome's ensureMonthlyChallenge — dropped that
      // chapter's progress on the floor. Create the challenge and carry on instead; the target is
      // the free one here because this path has no profile to read, and ensureMonthlyChallenge
      // upgrades it in place once Platinum is known.
      await ensureMonthlyChallenge(uid, false);
      snap = await getDoc(ref);
      if (!snap.exists()) return;
    }
    const challenge = snap.data() as ReadingChallenge;
    if (challenge.completed) {
      const current = auth.currentUser;
      if (current?.uid === uid) {
        const token = await current.getIdToken();
        await fetch("/api/coins/reading-reward", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ action: "monthly_challenge" }),
        }).catch(() => {});
      }
      return;
    }

    const next = challenge.current + 1;
    const justCompleted = next >= challenge.target;

    await setDoc(
      ref,
      {
        current: next,
        ...(justCompleted ? { completed: true, completedAt: new Date().toISOString() } : {}),
      },
      { merge: true }
    );

    // Monetary rewards are settled idempotently on the server. Even if a network
    // error interrupts this request, a later reading event retries outstanding
    // milestones rather than silently losing the user's earned coins.
    const current = auth.currentUser;
    if (current?.uid === uid) {
      const token = await current.getIdToken();
      await fetch("/api/coins/reading-reward", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "monthly_challenge" }),
      }).catch(() => {});
    }
  } catch (error) {
    await logError(error, { operation: "challenges.recordChapterForChallenge", uid });
  }
}

export async function getActiveChallenges(uid: string): Promise<ReadingChallenge[]> {
  try {
    const snap = await getDocs(query(collection(db, CHALLENGES, uid, "entries"), where("completed", "==", false)));
    return snap.docs.map((d) => d.data() as ReadingChallenge);
  } catch {
    return [];
  }
}

export async function getChallengeHistory(uid: string, take = 12): Promise<ReadingChallenge[]> {
  try {
    const snap = await getDocs(query(collection(db, CHALLENGES, uid, "entries"), orderBy("createdAt", "desc"), limit(take)));
    return snap.docs.map((d) => d.data() as ReadingChallenge);
  } catch {
    return [];
  }
}

/** "Read every day this week — N/7" — derived entirely from the existing streakDays array
 * (lib/payments.ts's claimStreak), no separate tracking needed. */
export function streakWeekProgress(streakDays: string[] | undefined): { current: number; target: 7 } {
  const set = new Set(streakDays ?? []);
  let current = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    if (set.has(d.toISOString().slice(0, 10))) current += 1;
  }
  return { current, target: 7 };
}

/* ---------------------------- Community (admin-created) challenges ---------------------------- */

export interface CommunityChallenge {
  id: string;
  title: string;
  description: string;
  targetChapters: number;
  reward: number;
  startsAt: string;
  endsAt: string;
  createdBy: string;
  createdAt: string;
}

export async function createCommunityChallenge(
  input: Omit<CommunityChallenge, "id" | "createdAt">
): Promise<string> {
  const ref = doc(collection(db, COMMUNITY));
  await setDoc(ref, { ...input, id: ref.id, createdAt: new Date().toISOString() });
  return ref.id;
}

/** The single currently-running community challenge (if any) — home feed banner reads this. */
export async function getActiveCommunityChallenge(): Promise<CommunityChallenge | null> {
  try {
    const now = new Date().toISOString();
    const snap = await getDocs(query(collection(db, COMMUNITY), where("endsAt", ">=", now), orderBy("endsAt", "asc"), limit(1)));
    const doc0 = snap.docs[0];
    return doc0 ? ({ id: doc0.id, ...doc0.data() } as CommunityChallenge) : null;
  } catch (error) {
    await logError(error, { operation: "challenges.getActiveCommunityChallenge" });
    return null;
  }
}

function participantDoc(challengeId: string, uid: string) {
  return doc(db, COMMUNITY, challengeId, "participants", uid);
}

/** Fire-and-forget — bumps this reader's progress on the currently-active community challenge (if
 * any), called alongside the personal-challenge tracker. */
export async function bumpCommunityChallengeProgress(uid: string, displayName: string): Promise<void> {
  try {
    const active = await getActiveCommunityChallenge();
    if (!active) return;
    await setDoc(
      participantDoc(active.id, uid),
      { uid, displayName, chapters: increment(1) },
      { merge: true }
    );
  } catch (error) {
    await logError(error, { operation: "challenges.bumpCommunityChallengeProgress", uid });
  }
}

export interface LeaderboardEntry {
  uid: string;
  displayName: string;
  chapters: number;
}

export async function getCommunityLeaderboard(challengeId: string, take = 10): Promise<LeaderboardEntry[]> {
  try {
    const snap = await getDocs(
      query(collection(db, COMMUNITY, challengeId, "participants"), orderBy("chapters", "desc"), limit(take))
    );
    return snap.docs.map((d) => d.data() as LeaderboardEntry);
  } catch {
    return [];
  }
}

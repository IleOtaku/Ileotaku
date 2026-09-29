"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Flame, Target } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getActiveChallenges, getChallengeHistory, streakWeekProgress } from "@/lib/challenges";
import type { ReadingChallenge } from "@/types";

function ProgressBar({ current, target }: { current: number; target: number }) {
  const pct = target > 0 ? Math.min(100, (current / target) * 100) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-bg4">
      <div className="h-full rounded-full bg-gradient-to-r from-clay to-gold transition-[width]" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Missing Features sprint, Part 7 — profile's "Reading Goals" section: this month's
 * auto-created challenge, the streak-derived weekly goal, and a small history of past months. */
export default function ReadingGoalsSection() {
  const { user, profile } = useAuth();
  const [active, setActive] = useState<ReadingChallenge[] | null>(null);
  const [history, setHistory] = useState<ReadingChallenge[]>([]);

  useEffect(() => {
    if (!user) return;
    getActiveChallenges(user.uid).then(setActive);
    getChallengeHistory(user.uid).then(setHistory);
  }, [user]);

  const weekly = streakWeekProgress(profile?.streakDays);
  const pastCompleted = history.filter((h) => h.completed);

  return (
    <div className="mb-8 flex flex-col gap-4">
      <h3 className="flex items-center gap-2 font-syne text-sm font-semibold text-text">
        <Target className="h-4 w-4 text-gold" /> This Month&apos;s Challenge
      </h3>

      {active === null ? (
        <div className="h-24 animate-pulse rounded-2xl bg-bg3" />
      ) : active.length === 0 ? (
        <p className="font-noto text-xs text-muted">Your reading challenge for this month is being set up — check back shortly.</p>
      ) : (
        active.map((c) => (
          <div key={c.id} className="rounded-2xl border border-bg4 bg-bg2 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="font-noto text-sm text-text">
                🎯 Read {c.target} chapters in {c.period.split(" ")[0]} — {c.current}/{c.target} complete
              </p>
              {c.completed && <CheckCircle2 className="h-5 w-5 shrink-0 text-gold" />}
            </div>
            <div className="mt-2">
              <ProgressBar current={c.current} target={c.target} />
            </div>
            <p className="mt-1.5 font-noto text-[11px] text-muted">Milestones: 5, 10, 20, 50 chapters — reward {c.reward} 🪙 on completion.</p>
          </div>
        ))
      )}

      <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
        <div className="flex items-center gap-2">
          <Flame className="h-4 w-4 text-clay2" />
          <p className="font-noto text-sm text-text">
            Read every day this week — {weekly.current}/{weekly.target} days
          </p>
        </div>
        <div className="mt-2">
          <ProgressBar current={weekly.current} target={weekly.target} />
        </div>
      </div>

      {pastCompleted.length > 0 && (
        <div>
          <p className="mb-2 font-noto text-xs font-semibold text-muted">Challenge History</p>
          <div className="flex flex-col gap-1.5">
            {pastCompleted.map((c) => (
              <div key={c.id} className="flex items-center gap-2 rounded-lg border border-bg4 bg-bg px-3 py-2 font-noto text-xs text-muted">
                <CheckCircle2 className="h-3.5 w-3.5 text-gold" />
                {c.period} — {c.target} chapters completed
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

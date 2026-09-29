"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Target } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getActiveChallenges } from "@/lib/challenges";
import type { ReadingChallenge } from "@/types";

/** Missing Features sprint, Part 7 — compact version of the profile's Reading Goals card, for the
 * home feed. Shows nothing while there's no active challenge yet (ensureMonthlyChallenge, fired
 * from SiteChrome, creates one within moments of sign-in). */
export default function MonthlyChallengeCard() {
  const { user } = useAuth();
  const [challenge, setChallenge] = useState<ReadingChallenge | null>(null);

  useEffect(() => {
    if (!user) return;
    getActiveChallenges(user.uid).then((list) => setChallenge(list.find((c) => c.type === "monthly_chapters") ?? null));
  }, [user]);

  if (!challenge) return null;
  const pct = challenge.target > 0 ? Math.min(100, (challenge.current / challenge.target) * 100) : 0;

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-bg4 bg-bg2 p-6">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <Target className="h-4 w-4 text-gold" /> Monthly Challenge
        </span>
        {challenge.completed && <CheckCircle2 className="h-5 w-5 text-gold" />}
      </div>
      <p className="font-noto text-xs text-muted">
        🎯 Read {challenge.target} chapters this month — {challenge.current}/{challenge.target}
      </p>
      <div className="h-2 w-full overflow-hidden rounded-full bg-bg4">
        <div className="h-full rounded-full bg-gradient-to-r from-clay to-gold transition-[width]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

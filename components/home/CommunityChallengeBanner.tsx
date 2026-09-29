"use client";

import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import { getActiveCommunityChallenge, getCommunityLeaderboard, type CommunityChallenge, type LeaderboardEntry } from "@/lib/challenges";

/** Missing Features sprint, Part 7 — the admin-created platform-wide challenge banner, with a
 * top-10 leaderboard. Renders nothing when no community challenge is currently running. */
export default function CommunityChallengeBanner() {
  const [challenge, setChallenge] = useState<CommunityChallenge | null | undefined>(undefined);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    getActiveCommunityChallenge().then((c) => {
      if (cancelled) return;
      setChallenge(c);
      if (c) getCommunityLeaderboard(c.id).then((lb) => !cancelled && setLeaderboard(lb));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!challenge) return null;

  return (
    <div className="rounded-2xl border border-gold/30 bg-gradient-to-br from-gold/10 to-clay/10 p-6">
      <div className="flex items-center gap-2">
        <Trophy className="h-5 w-5 text-gold" />
        <p className="font-cinzel text-lg text-gold">{challenge.title}</p>
      </div>
      <p className="mt-1 font-noto text-sm text-muted">{challenge.description}</p>
      <p className="mt-2 font-noto text-xs font-semibold text-clay2">
        Read {challenge.targetChapters} chapters to win {challenge.reward} coins — ends{" "}
        {new Date(challenge.endsAt).toLocaleDateString()}
      </p>

      {leaderboard.length > 0 && (
        <div className="mt-4 flex flex-col gap-1">
          <p className="mb-1 font-noto text-[11px] font-semibold uppercase tracking-wide text-muted">Top Readers</p>
          {leaderboard.map((entry, i) => (
            <div key={entry.uid} className="flex items-center justify-between font-noto text-xs text-text">
              <span>
                #{i + 1} {entry.displayName}
              </span>
              <span className="text-muted">{entry.chapters} chapters</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

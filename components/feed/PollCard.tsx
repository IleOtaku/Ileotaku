"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Check } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { votePoll } from "@/lib/creatorFeed";
import type { CreatorPost } from "@/types";

export interface PollCardProps {
  post: CreatorPost;
  onVoted?: (options: NonNullable<CreatorPost["options"]>) => void;
}

/** Missing Features sprint, Part 9 — poll post rendering: tappable option bars before voting,
 * percentage-filled bars (with the voter's own choice highlighted) after. Voters are anonymous to
 * everyone but an admin looking at the raw Firestore doc — this component itself never shows who
 * voted for what, only aggregate counts. */
export default function PollCard({ post, onVoted }: PollCardProps) {
  const { user } = useAuth();
  const [voting, setVoting] = useState(false);
  const options = post.options ?? [];
  const expired = !!post.expiresAt && new Date(post.expiresAt).getTime() < Date.now();
  const myChoice = user ? options.findIndex((o) => o.votedBy.includes(user.uid)) : -1;
  const hasVoted = myChoice !== -1;
  const totalVotes = options.reduce((sum, o) => sum + o.votes, 0);

  async function handleVote(index: number) {
    if (!user || voting || expired || index === myChoice) return;
    setVoting(true);
    try {
      await votePoll(post.id, index, user.uid);
      const next = options.map((o, i) => {
        const votedBy = o.votedBy.filter((u) => u !== user.uid);
        if (i === index) votedBy.push(user.uid);
        return { ...o, votedBy, votes: votedBy.length };
      });
      onVoted?.(next);
    } catch {
      toast.error("Couldn't record your vote.");
    } finally {
      setVoting(false);
    }
  }

  const showResults = hasVoted || expired;

  return (
    <div className="mt-3 flex flex-col gap-2 rounded-xl border border-bg4 bg-bg2 p-3" onClick={(e) => e.stopPropagation()}>
      <p className="font-syne text-sm font-semibold text-text">{post.content}</p>
      <div className="flex flex-col gap-1.5">
        {options.map((opt, i) => {
          const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
          const isMine = i === myChoice;
          return (
            <button
              key={i}
              type="button"
              onClick={() => handleVote(i)}
              disabled={voting || expired || isMine || !user}
              className={`relative overflow-hidden rounded-lg border px-3 py-2 text-left font-noto text-sm transition-colors ${
                isMine ? "border-clay text-clay2" : "border-bg4 text-text"
              } ${!showResults ? "hover:border-clay" : ""}`}
            >
              {showResults && (
                <span
                  className="absolute inset-y-0 left-0 bg-clay/15 transition-[width]"
                  style={{ width: `${pct}%` }}
                />
              )}
              <span className="relative flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  {isMine && <Check className="h-3.5 w-3.5" />}
                  {opt.text}
                </span>
                {showResults && <span className="shrink-0 font-mono text-xs">{pct}%</span>}
              </span>
            </button>
          );
        })}
      </div>
      <p className="font-noto text-[11px] text-muted">
        {totalVotes.toLocaleString()} vote{totalVotes === 1 ? "" : "s"}
        {hasVoted && !expired ? " · Tap another answer to change your vote" : ""}
        {expired ? " · Poll closed" : post.expiresAt ? ` · Ends ${new Date(post.expiresAt).toLocaleDateString()}` : ""}
      </p>
    </div>
  );
}

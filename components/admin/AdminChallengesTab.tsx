"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, Trophy } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { createCommunityChallenge, getActiveCommunityChallenge, type CommunityChallenge } from "@/lib/challenges";

/** Missing Features sprint, Part 7 — admin panel's "Community Challenges" tab: a single running
 * platform-wide challenge at a time, shown on the home feed via CommunityChallengeBanner. */
export default function AdminChallengesTab() {
  const { profile } = useAuth();
  const [current, setCurrent] = useState<CommunityChallenge | null | undefined>(undefined);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [targetChapters, setTargetChapters] = useState(100);
  const [reward, setReward] = useState(500);
  const [days, setDays] = useState(14);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    getActiveCommunityChallenge().then(setCurrent);
  }, []);

  async function handleCreate() {
    if (!profile || !title.trim() || creating) return;
    setCreating(true);
    try {
      const now = new Date();
      const endsAt = new Date(now.getTime() + days * 86_400_000).toISOString();
      const id = await createCommunityChallenge({
        title: title.trim(),
        description: description.trim(),
        targetChapters,
        reward,
        startsAt: now.toISOString(),
        endsAt,
        createdBy: profile.uid,
      });
      setCurrent({ id, title, description, targetChapters, reward, startsAt: now.toISOString(), endsAt, createdBy: profile.uid, createdAt: now.toISOString() });
      toast.success("Community challenge launched.");
      setTitle("");
      setDescription("");
    } catch {
      toast.error("Couldn't create that challenge.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="max-w-lg rounded-2xl border border-bg4 bg-bg2 p-5">
      <h3 className="mb-4 flex items-center gap-2 font-syne text-sm font-semibold text-text">
        <Trophy className="h-4 w-4 text-gold" /> Community Reading Challenge
      </h3>

      {current && new Date(current.endsAt) > new Date() && (
        <div className="mb-4 rounded-xl border border-gold/30 bg-gold/10 p-3">
          <p className="font-syne text-sm font-semibold text-gold">{current.title}</p>
          <p className="font-noto text-xs text-muted">
            Running until {new Date(current.endsAt).toLocaleDateString()} — creating a new one replaces it as &quot;active&quot; once
            its own end date is reached.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. ÍléOtaku October Readathon" className="input-base" />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          placeholder="Read 100 chapters, win 500 coins"
          className="input-base resize-none"
        />
        <div className="grid grid-cols-3 gap-3">
          <label className="flex flex-col gap-1 font-noto text-xs text-muted">
            Target chapters
            <input type="number" min={1} value={targetChapters} onChange={(e) => setTargetChapters(Number(e.target.value))} className="input-base" />
          </label>
          <label className="flex flex-col gap-1 font-noto text-xs text-muted">
            Reward (coins)
            <input type="number" min={1} value={reward} onChange={(e) => setReward(Number(e.target.value))} className="input-base" />
          </label>
          <label className="flex flex-col gap-1 font-noto text-xs text-muted">
            Duration (days)
            <input type="number" min={1} value={days} onChange={(e) => setDays(Number(e.target.value))} className="input-base" />
          </label>
        </div>
        <button
          type="button"
          onClick={handleCreate}
          disabled={creating || !title.trim()}
          className="btn-primary flex items-center justify-center gap-2 text-sm disabled:opacity-50"
        >
          {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trophy className="h-4 w-4" />} Launch Challenge
        </button>
      </div>
    </div>
  );
}

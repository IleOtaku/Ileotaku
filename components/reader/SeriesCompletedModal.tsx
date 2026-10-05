"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Bell, BellRing, PartyPopper, UserPlus } from "lucide-react";
import { Modal } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { subscribeToSeries } from "@/lib/notifications";
import { followUser } from "@/lib/social";
import { getUserProfile } from "@/lib/firestore";

export interface SeriesCompletedModalProps {
  open: boolean;
  onClose: () => void;
  seriesTitle: string;
  chapterCount: number;
  workId: string;
  authorId?: string;
  alreadyFollowingAuthor: boolean;
}

/** Missing Features sprint, Part 12 — "🎉 You're all caught up!" celebratory modal, shown once the
 * reader's own per-series progress (lib/seriesProgress.ts) just crossed chapterCount. The 10-coin
 * bonus itself is awarded by recordSeriesChapterProgress before this ever opens; this is purely
 * the reader-facing celebration + the two obvious next actions (get notified, follow the creator). */
export default function SeriesCompletedModal({
  open,
  onClose,
  seriesTitle,
  chapterCount,
  workId,
  authorId,
  alreadyFollowingAuthor,
}: SeriesCompletedModalProps) {
  const { user } = useAuth();
  const [subscribed, setSubscribed] = useState(false);
  const [following, setFollowing] = useState(alreadyFollowingAuthor);
  const [busy, setBusy] = useState(false);

  async function handleSubscribe() {
    if (!user || busy) return;
    setBusy(true);
    try {
      await subscribeToSeries(user.uid, workId);
      setSubscribed(true);
      toast.success("You'll be notified of new chapters.");
    } catch {
      toast.error("Couldn't subscribe. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleFollow() {
    if (!user || !authorId || busy) return;
    setBusy(true);
    try {
      await followUser(user.uid, authorId);
      setFollowing(true);
      const fresh = await getUserProfile(user.uid);
      useAuth.getState().setProfile(fresh);
      toast.success("Now following!");
    } catch {
      toast.error("Couldn't follow. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} centered>
      <div className="flex flex-col items-center gap-3 py-4 text-center">
        <span className="text-5xl">🎉</span>
        <h2 className="font-cinzel text-xl text-gold">You&apos;re all caught up!</h2>
        <p className="font-noto text-sm text-muted">
          You&apos;ve read all {chapterCount} available chapter{chapterCount === 1 ? "" : "s"} of <span className="text-text">{seriesTitle}</span>.
        </p>
        <p className="flex items-center gap-1.5 font-noto text-sm font-semibold text-gold">
          <PartyPopper className="h-4 w-4" /> +10 coins for finishing!
        </p>

        <div className="mt-3 flex w-full flex-col gap-2">
          <button
            type="button"
            onClick={handleSubscribe}
            disabled={busy || subscribed}
            className="flex items-center justify-center gap-2 rounded-full bg-clay px-4 py-2.5 font-syne text-sm font-semibold text-ivory disabled:opacity-60"
          >
            {subscribed ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
            {subscribed ? "Notifying you" : "🔔 Notify me when a new chapter drops"}
          </button>
          {authorId && !following && (
            <button
              type="button"
              onClick={handleFollow}
              disabled={busy}
              className="flex items-center justify-center gap-2 rounded-full border border-bg4 px-4 py-2.5 font-syne text-sm font-semibold text-text hover:border-clay disabled:opacity-60"
            >
              <UserPlus className="h-4 w-4" /> Follow Creator
            </button>
          )}
          <button type="button" onClick={onClose} className="font-noto text-xs text-muted hover:text-text">
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

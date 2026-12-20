"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Lock, UserRound } from "lucide-react";
import toast from "react-hot-toast";
import { Avatar } from "@/components/ui/Avatar";
import { useAuth } from "@/hooks/useAuth";
import { getUserProfile } from "@/lib/firestore";
import {
  getVisitorCount,
  isVisitorRevealActive,
  purchaseVisitorReveal,
  subscribeToVisitors,
  type ProfileVisitor,
} from "@/lib/profileVisits";
import { formatTime } from "@/lib/utils";
import type { UserProfile } from "@/types";

interface VisitorRow extends ProfileVisitor {
  profile: UserProfile | null;
}

/** "Who Viewed Your Profile" — shown only on the signed-in user's own profile, between the stats
 * strip and the tabs. Real-time via subscribeToVisitors so a fresh visit appears without a
 * refresh. Anonymous entries (a Platinum visitor with hideProfileVisits on) stay a grey
 * silhouette + relative time until the owner spends coins to reveal the 3 most recent ones. */
export default function ProfileVisitorsSection() {
  const { user, loading: authLoading } = useAuth();
  const [visitors, setVisitors] = useState<VisitorRow[]>([]);
  const [weeklyCount, setWeeklyCount] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [revealActive, setRevealActive] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [loaded, setLoaded] = useState(false);

  // Error log bug: "Missing or insufficient permissions" on getVisitorCount/
  // isVisitorRevealActive, at the exact millisecond right after sign-in. Root cause — `user`
  // alone goes non-null the instant onAuthStateChanged fires, but Firestore's own internal auth
  // listener re-authenticating its active connection lags a beat behind that same event; a read
  // fired in that gap can transiently see the OLD (signed-out) credential. useAuth's `loading`
  // only flips false once the profile's first live snapshot has actually arrived (see
  // hooks/useAuth.ts), which gives Firestore's own handoff enough of a head start.
  useEffect(() => {
    if (!user || authLoading) return;
    getVisitorCount(user.uid).then(setWeeklyCount);
    isVisitorRevealActive(user.uid, user.uid).then(setRevealActive);
  }, [user, authLoading]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const unsub = subscribeToVisitors(user.uid, (raw) => {
      // A successful purchase reveals exactly the three newest anonymous
      // visitors. Older hidden visitors stay anonymous even while unlocked.
      const newestThree = new Set(raw.filter((v) => v.isAnonymous).slice(0, 3).map((v) => v.visitorUid));
      Promise.all(
        raw.map(async (v) => ({
          ...v,
          profile: !v.locked && (!v.isAnonymous || (revealActive && newestThree.has(v.visitorUid)))
            ? await getUserProfile(v.visitorUid).catch(() => null) : null,
        }))
      ).then((rows) => {
        if (!active) return;
        setVisitors(rows);
        setLoaded(true);
      });
    });
    return () => { active = false; unsub(); };
  }, [user, revealActive]);

  if (!user || !loaded || visitors.length === 0) return null;

  const anonymousCount = visitors.filter((v) => v.isAnonymous).length;
  const locked = visitors.some((v) => v.locked);
  const shown = expanded ? visitors : visitors.slice(0, 3);

  async function handleReveal() {
    if (!user) return;
    setRevealing(true);
    try {
      const result = await purchaseVisitorReveal(user.uid, user.uid);
      if (result.success) {
        setRevealActive(true);
        toast.success("Visitors revealed for the next 24 hours!");
      } else {
        toast.error(result.message ?? "Couldn't reveal your visitors.");
      }
    } finally {
      setRevealing(false);
    }
  }

  return (
    <div className="mt-8 rounded-2xl border border-bg4 bg-bg2 p-5">
      <p className="font-syne text-sm font-semibold text-text">
        {weeklyCount.toLocaleString()} {weeklyCount === 1 ? "person" : "people"} visited your
        profile this week
      </p>

      {locked && (
        <div className="mt-4">
          <div className="flex flex-col gap-3" aria-hidden="true">
            {visitors.slice(0, 3).map((v) => (
              <div key={v.visitorUid} className="flex items-center gap-3">
                <span className="h-9 w-9 shrink-0 rounded-full bg-gradient-to-br from-gold/40 to-bg4 blur-[2px]" />
                <span className="min-w-0 flex-1">
                  <span className="block h-3 w-32 max-w-full rounded-full bg-bg4 blur-[1.5px]" />
                  <span className="mt-1.5 block font-noto text-xs text-muted">{formatTime(v.visitedAt)}</span>
                </span>
              </div>
            ))}
          </div>
          <Link href="/pricing" className="btn-primary mt-4 inline-flex text-xs">
            <Lock className="h-3.5 w-3.5" /> See who with Platinum
          </Link>
        </div>
      )}

      {!locked && <div className="mt-4 flex flex-col gap-3">
        {shown.map((v) => {
          const isKnown = !v.isAnonymous || (revealActive && v.profile !== null);
          const name = isKnown ? v.profile?.displayName ?? "Someone" : "Someone";
          const row = (
            <div className="flex items-center gap-3">
              {isKnown && v.profile ? (
                <Avatar uid={v.profile.uid} photoURL={v.profile.photoURL} displayName={v.profile.displayName} size={36} />
              ) : (
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-bg4 text-muted">
                  <UserRound className="h-5 w-5" />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-syne text-sm font-semibold text-text">
                  {isKnown && v.profile ? name : "Someone viewed your profile"}
                </span>
                <span className="block font-noto text-xs text-muted">{formatTime(v.visitedAt)}</span>
              </span>
            </div>
          );
          return isKnown && v.profile ? (
            <Link key={v.visitorUid} href={`/profile/${v.visitorUid}`} className="transition-opacity hover:opacity-80">
              {row}
            </Link>
          ) : (
            <div key={v.visitorUid}>{row}</div>
          );
        })}
      </div>}

      {!locked && <div className="mt-4 flex flex-wrap items-center gap-3">
        {!expanded && visitors.length > 3 && (
          <button type="button" onClick={() => setExpanded(true)} className="font-syne text-xs text-muted hover:text-gold">
            See all visitors
          </button>
        )}
        {anonymousCount > 0 && !revealActive && (
          <button
            type="button"
            onClick={handleReveal}
            disabled={revealing}
            className="btn-ghost ml-auto text-xs disabled:opacity-60"
          >
            Reveal anonymous visitors — 10 coins
          </button>
        )}
      </div>}
    </div>
  );
}

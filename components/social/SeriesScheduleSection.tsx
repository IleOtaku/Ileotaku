"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, Bell, BellRing, Calendar } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { isSubscribedToSeries, subscribeToSeries, unsubscribeFromSeries } from "@/lib/notifications";

export interface SeriesScheduleInfo {
  updateSchedule?: string;
  nextChapterExpected?: string;
  contentWarnings?: string[];
}

/** Missing Features sprint, Parts 11 & 14 — the update-schedule / next-chapter line with its
 * "🔔 Notify me" subscribe button, plus the content-warnings notice, shared by both series detail
 * pages (manga-format's MangaDetailData and prose's PublishedSeries both carry this shape).
 * Renders nothing for a series with neither a schedule nor any warnings set. */
export default function SeriesScheduleSection({ workId, series }: { workId: string; series: SeriesScheduleInfo }) {
  const { user } = useAuth();
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warningsDismissed, setWarningsDismissed] = useState(false);

  useEffect(() => {
    if (!user) return;
    isSubscribedToSeries(user.uid, workId).then(setSubscribed);
  }, [user, workId]);

  useEffect(() => {
    setWarningsDismissed(sessionStorage.getItem(`warnings-seen-${workId}`) === "1");
  }, [workId]);

  async function toggleSubscribe() {
    if (!user || busy) return;
    setBusy(true);
    const was = subscribed;
    setSubscribed(!was);
    try {
      if (was) await unsubscribeFromSeries(user.uid, workId);
      else await subscribeToSeries(user.uid, workId);
      toast.success(was ? "Unsubscribed." : "You'll be notified of new chapters.");
    } catch {
      setSubscribed(was);
      toast.error("Couldn't update that subscription.");
    } finally {
      setBusy(false);
    }
  }

  function dismissWarnings() {
    setWarningsDismissed(true);
    sessionStorage.setItem(`warnings-seen-${workId}`, "1");
  }

  const hasSchedule = !!series.updateSchedule || !!series.nextChapterExpected;
  const warnings = series.contentWarnings ?? [];

  return (
    <div className="flex flex-col gap-3">
      {hasSchedule && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-bg4 bg-bg2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3 font-noto text-xs text-muted">
            {series.updateSchedule && (
              <span className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-gold" /> Updates {series.updateSchedule}
              </span>
            )}
            {series.nextChapterExpected && (
              <span className="flex items-center gap-1.5">
                📅 Next chapter: {new Date(series.nextChapterExpected).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              </span>
            )}
          </div>
          {user && (
            <button
              type="button"
              onClick={toggleSubscribe}
              disabled={busy}
              className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 font-syne text-xs font-semibold transition-colors disabled:opacity-60 ${
                subscribed ? "bg-gold/15 text-gold" : "bg-clay text-ivory hover:bg-clay2"
              }`}
            >
              {subscribed ? <BellRing className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
              {subscribed ? "Notifying" : "Notify me"}
            </button>
          )}
        </div>
      )}

      {warnings.length > 0 &&
        (warningsDismissed ? (
          <div className="flex flex-wrap gap-1.5">
            {warnings.map((w) => (
              <span key={w} className="rounded-full bg-clay/15 px-2.5 py-1 font-noto text-[11px] text-clay2">
                {w}
              </span>
            ))}
          </div>
        ) : (
          <div className="flex items-start gap-3 rounded-xl border border-clay/40 bg-clay/10 p-4">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-clay2" />
            <div className="min-w-0 flex-1">
              <p className="font-noto text-sm text-text">This series contains: {warnings.join(", ")}</p>
              <button type="button" onClick={dismissWarnings} className="mt-1.5 font-noto text-xs font-semibold text-clay2 hover:underline">
                Got it
              </button>
            </div>
          </div>
        ))}
    </div>
  );
}

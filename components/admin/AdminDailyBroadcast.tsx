"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { CalendarClock, Loader2 } from "lucide-react";
import { dailyBroadcastApi } from "@/lib/admin";
import { DAILY_ANNOUNCEMENTS, upcomingDaily } from "@/lib/dailyAnnouncements";

/** Admin > Announcements: the daily 12:00 WAT broadcast. On/off switch and the next week's messages. */
export default function AdminDailyBroadcast() {
  const [state, setState] = useState<{ enabled: boolean; updatedAt: string | null; updatedByName: string | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [now] = useState(() => Date.now());
  const upcoming = upcomingDaily(now, 7);

  useEffect(() => {
    dailyBroadcastApi().then(setState).catch(() => setState({ enabled: true, updatedAt: null, updatedByName: null }));
  }, []);

  async function toggle() {
    if (!state) return;
    const next = !state.enabled;
    if (!next && !window.confirm("Pause the daily broadcast? Nobody gets the 12:00 message until you turn it back on.")) return;
    setSaving(true);
    try {
      setState(await dailyBroadcastApi(next));
      toast.success(next ? "Daily broadcast is on." : "Daily broadcast paused.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't change it.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 font-syne text-sm font-semibold text-text">
            <CalendarClock className="h-4 w-4 shrink-0 text-gold" /> Daily broadcast, 12:00 WAT
          </h3>
          <p className="mt-1 font-noto text-xs text-muted">
            One of {DAILY_ANNOUNCEMENTS.length} messages goes to everyone each day, in-app and as a push. People who turned announcement pushes off only get the in-app one.
          </p>
          {state?.updatedAt && (
            <p className="mt-1 font-noto text-[11px] text-muted">Last changed by {state.updatedByName ?? "an admin"} on {new Date(state.updatedAt).toLocaleString()}</p>
          )}
        </div>
        <button
          type="button"
          onClick={toggle}
          disabled={!state || saving}
          role="switch"
          aria-checked={state?.enabled ?? false}
          className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 font-syne text-xs font-semibold transition ${state?.enabled ? "bg-gold text-bg" : "border border-bg4 text-muted"}`}
        >
          {saving || !state ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {state?.enabled ? "On" : "Paused"}
        </button>
      </div>

      <ol className="mt-4 flex flex-col gap-2">
        {(showAll ? DAILY_ANNOUNCEMENTS.map((m, index) => ({ ...m, index, date: "" })) : upcoming).map((m) => (
          <li key={`${m.date}-${m.index}`} className="rounded-xl border border-bg4 bg-bg3/40 p-3">
            <p className="font-noto text-[11px] text-muted">
              {m.date ? new Date(`${m.date}T12:00:00+01:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : `#${m.index + 1}`} · {m.link}
            </p>
            <p className="mt-0.5 break-words font-syne text-sm font-semibold text-text">{m.title}</p>
            <p className="mt-0.5 break-words font-noto text-xs text-muted">{m.body}</p>
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-3 font-syne text-xs font-semibold text-gold">
        {showAll ? "Show the next 7 days" : `Show all ${DAILY_ANNOUNCEMENTS.length}`}
      </button>
    </div>
  );
}

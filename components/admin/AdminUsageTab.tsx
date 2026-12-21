"use client";

import { useCallback, useEffect, useState } from "react";
import { Globe, RefreshCw, Smartphone, Users as UsersIcon, Layers } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { callApi } from "@/lib/payouts";

interface UsageReport {
  generatedAt: string;
  windows: Record<"today" | "week" | "month", { app: number; web: number; both: number; total: number }>;
  daily: { day: string; app: number; web: number }[];
  appVersions: { version: string; people: number }[];
  everOnApp: number;
  everOnWeb: number;
  registeredUsers: number;
  appInstalls: { devices: number; people: number; activeThisMonth: number };
  trackingSince: string | null;
}

/** Validated against the admin card surface (#1a1510): both pass the categorical checks. */
const APP = "#c08a24";
const WEB = "#4a9be0";
const WINDOWS = [
  { key: "today", label: "Today" },
  { key: "week", label: "Last 7 days" },
  { key: "month", label: "Last 30 days" },
] as const;

const fmt = (n: number) => n.toLocaleString("en-NG");
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function Tile({ icon: Icon, label, value, note, swatch }: { icon: typeof Globe; label: string; value: string; note?: string; swatch?: string }) {
  return (
    <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
      <div className="flex items-center gap-2 text-muted">
        {swatch ? <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: swatch }} /> : null}
        <Icon className="h-4 w-4" aria-hidden />
        <span className="font-syne text-xs font-semibold uppercase tracking-wide">{label}</span>
      </div>
      <p className="mt-2 font-cinzel text-3xl text-text">{value}</p>
      {note ? <p className="mt-1 font-noto text-xs text-muted">{note}</p> : null}
    </div>
  );
}

/** Two bars per day (app, website) on one axis, with a hover/focus readout and a table view. */
function DailyChart({ daily }: { daily: UsageReport["daily"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...daily.flatMap((d) => [d.app, d.web]));
  const height = 160;
  const shown = hover === null ? null : daily[hover];
  return (
    <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-syne text-sm font-semibold text-text">People each day, last 14 days</h3>
          <div className="mt-1 flex items-center gap-4 font-noto text-xs text-muted">
            <span className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: APP }} />Android app</span>
            <span className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: WEB }} />Website</span>
          </div>
        </div>
        <button type="button" onClick={() => setTable(!table)} className="rounded-full border border-bg4 px-3 py-1 font-syne text-xs text-muted hover:border-gold hover:text-gold">
          {table ? "Show chart" : "Show table"}
        </button>
      </div>
      {table ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[320px] font-noto text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1.5 font-normal">Day</th><th className="py-1.5 text-right font-normal">App</th><th className="py-1.5 text-right font-normal">Website</th></tr></thead>
            <tbody>{daily.map((d) => <tr key={d.day} className="border-t border-bg4 text-text"><td className="py-1.5">{shortDay(d.day)}</td><td className="py-1.5 text-right tabular-nums">{fmt(d.app)}</td><td className="py-1.5 text-right tabular-nums">{fmt(d.web)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <>
          <p className="mt-3 h-5 font-noto text-xs text-text" aria-live="polite">
            {shown ? <>{shortDay(shown.day)}: <span className="tabular-nums">{fmt(shown.app)}</span> on the app · <span className="tabular-nums">{fmt(shown.web)}</span> on the website</> : <span className="text-muted">Hover or tap a day for its numbers.</span>}
          </p>
          <div className="relative mt-2" style={{ height }}>
            <div aria-hidden className="absolute inset-x-0 top-0 border-t border-dashed border-bg4" />
            <span aria-hidden className="absolute right-0 top-0 -translate-y-full font-noto text-[10px] text-muted tabular-nums">{fmt(max)}</span>
            <div className="absolute inset-0 flex items-end gap-1 border-b border-muted2">
              {daily.map((d, i) => (
                <button
                  key={d.day}
                  type="button"
                  aria-label={`${shortDay(d.day)}: ${d.app} on the app, ${d.web} on the website`}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  onClick={() => setHover(hover === i ? null : i)}
                  className={`flex h-full flex-1 items-end justify-center gap-[2px] rounded-t-md ${hover === i ? "bg-white/5" : ""}`}
                >
                  <span className="w-[38%] max-w-3 rounded-t" style={{ height: `${(d.app / max) * 100}%`, minHeight: d.app ? 2 : 0, background: APP }} />
                  <span className="w-[38%] max-w-3 rounded-t" style={{ height: `${(d.web / max) * 100}%`, minHeight: d.web ? 2 : 0, background: WEB }} />
                </button>
              ))}
            </div>
          </div>
          <div className="mt-1 flex justify-between font-noto text-[10px] text-muted">
            <span>{daily[0] ? shortDay(daily[0].day) : ""}</span>
            <span>{daily.length ? shortDay(daily[daily.length - 1].day) : ""}</span>
          </div>
        </>
      )}
    </section>
  );
}

/** Admin → Usage: how many people use the Android app and how many use the website. */
export default function AdminUsageTab() {
  const { user } = useAuth();
  const [report, setReport] = useState<UsageReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<(typeof WINDOWS)[number]["key"]>("week");

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError("");
    try {
      const data = await callApi<{ report: UsageReport }>(user, "/api/admin/usage");
      setReport(data.report);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load usage.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on open
    void load();
  }, [load]);

  const w = report?.windows[range];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-cinzel text-xl text-text">App vs website</h2>
          <p className="font-noto text-xs text-muted">
            People, not visits: each account (or signed-out browser) counts once per day per platform.
            {report?.trackingSince ? ` Counting since ${shortDay(report.trackingSince)}.` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div role="radiogroup" aria-label="Time range" className="flex rounded-full border border-bg4 p-0.5">
            {WINDOWS.map((item) => (
              <button key={item.key} type="button" role="radio" aria-checked={range === item.key} onClick={() => setRange(item.key)}
                className={`rounded-full px-3 py-1 font-syne text-xs font-semibold ${range === item.key ? "bg-gold text-bg" : "text-muted hover:text-text"}`}>
                {item.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => void load()} aria-label="Refresh" className="rounded-full border border-bg4 p-2 text-muted hover:border-gold hover:text-gold">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {error ? <p className="rounded-xl border border-clay/40 bg-clay/10 p-3 font-noto text-sm text-clay2">{error}</p> : null}

      {w ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile icon={Smartphone} label="Android app" value={fmt(w.app)} swatch={APP} note={w.total ? `${Math.round((w.app / w.total) * 100)}% of people` : undefined} />
          <Tile icon={Globe} label="Website" value={fmt(w.web)} swatch={WEB} note={w.total ? `${Math.round((w.web / w.total) * 100)}% of people` : undefined} />
          <Tile icon={Layers} label="Used both" value={fmt(w.both)} note="Counted in each" />
          <Tile icon={UsersIcon} label="People in total" value={fmt(w.total)} note="App + website, each person once" />
        </div>
      ) : loading ? <p className="font-noto text-sm text-muted">Loading…</p> : null}

      {report ? (
        <>
          <DailyChart daily={report.daily} />
          <div className="grid gap-3 lg:grid-cols-2">
            <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
              <h3 className="font-syne text-sm font-semibold text-text">App versions in use (last 30 days)</h3>
              {report.appVersions.length ? (
                <table className="mt-3 w-full font-noto text-sm">
                  <tbody>
                    {report.appVersions.map((v) => (
                      <tr key={v.version} className="border-t border-bg4 first:border-t-0">
                        <td className="py-1.5 text-text">{v.version === "unknown" ? "Older than 0.14.2" : v.version}</td>
                        <td className="py-1.5 text-right tabular-nums text-text">{fmt(v.people)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="mt-2 font-noto text-sm text-muted">No app visits recorded yet.</p>}
            </section>
            <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
              <h3 className="font-syne text-sm font-semibold text-text">All time</h3>
              <dl className="mt-3 grid grid-cols-2 gap-y-2 font-noto text-sm">
                <dt className="text-muted">Registered accounts</dt><dd className="text-right tabular-nums text-text">{fmt(report.registeredUsers)}</dd>
                <dt className="text-muted">Ever seen on the app</dt><dd className="text-right tabular-nums text-text">{fmt(report.everOnApp)}</dd>
                <dt className="text-muted">Ever seen on the website</dt><dd className="text-right tabular-nums text-text">{fmt(report.everOnWeb)}</dd>
                <dt className="text-muted">Phones with notifications on</dt><dd className="text-right tabular-nums text-text">{fmt(report.appInstalls.devices)}</dd>
                <dt className="text-muted">Accounts on those phones</dt><dd className="text-right tabular-nums text-text">{fmt(report.appInstalls.people)}</dd>
                <dt className="text-muted">Phones seen this month</dt><dd className="text-right tabular-nums text-text">{fmt(report.appInstalls.activeThisMonth)}</dd>
              </dl>
              <p className="mt-3 font-noto text-xs text-muted">
                The phone counts come from notification sign-ups, so they include app users from before usage counting began.
                Signed-out app visits are counted from app 0.14.2.
              </p>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}

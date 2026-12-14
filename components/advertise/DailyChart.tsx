"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { adDayKey, nairaLabel, type AdDailyStats } from "@/lib/adsConfig";

type Metric = "impressions" | "clicks" | "spendKobo";
const METRICS: { id: Metric; label: string }[] = [
  { id: "impressions", label: "Impressions" },
  { id: "clicks", label: "Clicks" },
  { id: "spendKobo", label: "Spend" },
];

const fmt = (m: Metric, v: number) => (m === "spendKobo" ? nairaLabel(v) : v.toLocaleString());

/**
 * One metric at a time over the last `days` days (one axis, never two scales). Every day is
 * shown, including days with nothing delivered, with a hover/focus tooltip and a table view.
 */
export default function DailyChart({ daily, days = 30, now }: { daily: AdDailyStats[]; days?: number; /** when the report was loaded */ now: number }) {
  const [metric, setMetric] = useState<Metric>("impressions");
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  // Drawn at the container's real pixel width so bars fill it and text isn't stretched.
  const wrapRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [asTable]);

  const series = useMemo(() => {
    const byDate = new Map(daily.map((d) => [d.date, d]));
    return Array.from({ length: days }, (_, i) => {
      const date = adDayKey(now - (days - 1 - i) * 86_400_000);
      const d = byDate.get(date);
      return { date, impressions: d?.impressions ?? 0, clicks: d?.clicks ?? 0, spendKobo: d?.spendKobo ?? 0 };
    });
  }, [daily, days, now]);

  const max = Math.max(1, ...series.map((d) => d[metric]));
  const H = 192, PAD_L = 4, PAD_B = 18, GAP = 2;
  const barW = (W - PAD_L) / series.length - GAP;
  const ticks = [max, max / 2];

  return (
    <section className="rounded-2xl border border-bg4 bg-bg2 p-4" aria-label="Daily results">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-syne text-sm font-semibold text-text">Last {days} days</h3>
        <div className="flex rounded-full bg-bg3 p-0.5" role="tablist">
          {METRICS.map((m) => (
            <button key={m.id} type="button" role="tab" aria-selected={metric === m.id} onClick={() => setMetric(m.id)}
              className={`rounded-full px-3 py-1 font-noto text-xs ${metric === m.id ? "bg-clay text-ivory" : "text-muted hover:text-text"}`}>{m.label}</button>
          ))}
        </div>
        <button type="button" onClick={() => setAsTable((v) => !v)} className="font-noto text-xs text-muted underline hover:text-text">
          {asTable ? "Show chart" : "Show table"}
        </button>
      </div>

      {asTable ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left font-noto text-xs">
            <thead className="sticky top-0 bg-bg2 text-muted"><tr><th className="py-1.5">Day</th><th className="text-right">Impressions</th><th className="text-right">Clicks</th><th className="text-right">Spend</th></tr></thead>
            <tbody>
              {[...series].reverse().map((d) => (
                <tr key={d.date} className="border-t border-bg4 text-text"><td className="py-1.5">{d.date}</td><td className="text-right tabular-nums">{d.impressions.toLocaleString()}</td><td className="text-right tabular-nums">{d.clicks.toLocaleString()}</td><td className="text-right tabular-nums">{nairaLabel(d.spendKobo)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative" ref={wrapRef}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block" role="img" aria-label={`${METRICS.find((m) => m.id === metric)?.label} per day`} onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => {
              const y = (H - PAD_B) * (1 - t / max);
              return (
                <g key={t}>
                  <line x1={0} x2={W} y1={y} y2={y} stroke="currentColor" className="text-white/10" strokeWidth={1} />
                  <text x={W} y={y - 3} textAnchor="end" className="fill-current text-muted" fontSize={10}>{fmt(metric, Math.round(t))}</text>
                </g>
              );
            })}
            <line x1={0} x2={W} y1={H - PAD_B} y2={H - PAD_B} stroke="currentColor" className="text-white/20" strokeWidth={1} />
            {series.map((d, i) => {
              const x = PAD_L + i * (barW + GAP);
              const h = (d[metric] / max) * (H - PAD_B);
              const r = Math.min(4, barW / 2, h);
              return (
                <g key={d.date} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${d.date}: ${fmt(metric, d[metric])}`}>
                  <rect x={x - GAP / 2} y={0} width={barW + GAP} height={H} fill="transparent" />
                  {h > 0 && (
                    <path fill="#c0603a" opacity={hover === null || hover === i ? 1 : 0.55}
                      d={`M${x},${H - PAD_B} V${H - PAD_B - h + r} Q${x},${H - PAD_B - h} ${x + r},${H - PAD_B - h} H${x + barW - r} Q${x + barW},${H - PAD_B - h} ${x + barW},${H - PAD_B - h + r} V${H - PAD_B} Z`} />
                  )}
                  {(i === 0 || i === series.length - 1 || i === Math.floor(series.length / 2)) && (
                    <text x={x + barW / 2} y={H - 4} textAnchor="middle" className="fill-current text-muted" fontSize={10}>{d.date.slice(5)}</text>
                  )}
                </g>
              );
            })}
          </svg>
          {hover !== null && (
            <div className="pointer-events-none absolute top-0 rounded-lg border border-bg4 bg-bg3 px-2.5 py-1.5 font-noto text-[11px] text-text shadow-xl"
              style={{ left: `min(calc(${((hover + 0.5) / series.length) * 100}% + 8px), calc(100% - 9rem))` }}>
              <p className="font-semibold">{series[hover].date}</p>
              <p>{series[hover].impressions.toLocaleString()} impressions</p>
              <p>{series[hover].clicks.toLocaleString()} clicks</p>
              <p>{nairaLabel(series[hover].spendKobo)} spent</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

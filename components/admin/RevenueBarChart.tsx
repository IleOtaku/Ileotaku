import type { DailyRevenuePoint } from "@/lib/admin";

export interface RevenueBarChartProps {
  data: DailyRevenuePoint[];
}

const PLOT_HEIGHT = 180;

const SERIES = [
  { key: "coinsNGN", label: "Coin sales", className: "bg-clay" },
  { key: "platinumNGN", label: "Platinum & Oba", className: "bg-gold" },
  { key: "otherNGN", label: "Ads, verification & other", className: "bg-plat" },
] as const;

const naira = (value: number) => `₦${Math.round(value).toLocaleString()}`;

/** ₦950, ₦12k, ₦1.5M: short enough for an axis label. */
function nairaShort(value: number): string {
  if (value >= 1_000_000) return `₦${+(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `₦${+(value / 1_000).toFixed(1)}k`;
  return `₦${Math.round(value)}`;
}

/** Rounds the week's best day up to 1, 2 or 5 × a power of ten, so the gridlines land on round
 * numbers (₦0 / ₦25k / ₦50k rather than ₦0 / ₦23,417 / ₦46,834). */
function niceCeiling(value: number): number {
  if (value <= 0) return 1000;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= value) ?? 10;
  return step * power;
}

const total = (point: DailyRevenuePoint) => point.coinsNGN + point.platinumNGN + (point.otherNGN ?? 0);

/**
 * Seven-day stacked revenue chart, built from plain CSS bars (no charting library). Each day's
 * bar is sized in pixels against a rounded-up scale, with gridlines and ₦ labels on the left, the
 * day's total above the bar and a per-category breakdown on hover or keyboard focus.
 *
 * The earlier version sized bars as a percentage of a column whose height was never set (the row
 * used `items-end`, so columns shrank to their label), which made every bar 0–4px tall: the chart
 * looked empty even on days with sales.
 */
export default function RevenueBarChart({ data }: RevenueBarChartProps) {
  const totals = data.map(total);
  const weekTotal = totals.reduce((sum, value) => sum + value, 0);
  const best = Math.max(0, ...totals);
  const bestIndex = best > 0 ? totals.indexOf(best) : -1;
  const scale = niceCeiling(best);
  const gridlines = [1, 0.75, 0.5, 0.25, 0];
  const lastIndex = data.length - 1;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-x-8 gap-y-2">
        <div>
          <p className="font-noto text-[11px] uppercase tracking-wider text-muted">Week total</p>
          <p className="font-cinzel text-2xl text-text">{naira(weekTotal)}</p>
        </div>
        <div>
          <p className="font-noto text-[11px] uppercase tracking-wider text-muted">Daily average</p>
          <p className="font-cinzel text-lg text-text">{naira(data.length ? weekTotal / data.length : 0)}</p>
        </div>
        {bestIndex >= 0 && (
          <div>
            <p className="font-noto text-[11px] uppercase tracking-wider text-muted">Best day</p>
            <p className="font-cinzel text-lg text-gold">
              {naira(best)}{" "}
              <span className="font-noto text-xs text-muted">{dayLabel(data[bestIndex].date, bestIndex === lastIndex)}</span>
            </p>
          </div>
        )}
      </div>

      <div className="flex gap-2">
        {/* Y axis */}
        <div className="relative w-12 shrink-0" style={{ height: PLOT_HEIGHT }} aria-hidden>
          {gridlines.map((fraction) => (
            <span
              key={fraction}
              className="absolute right-0 -translate-y-1/2 font-noto text-[10px] tabular-nums text-muted"
              style={{ top: (1 - fraction) * PLOT_HEIGHT }}
            >
              {nairaShort(scale * fraction)}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height: PLOT_HEIGHT }}>
            {gridlines.map((fraction) => (
              <div
                key={fraction}
                aria-hidden
                className={`absolute inset-x-0 border-t ${fraction === 0 ? "border-muted2" : "border-dashed border-bg4"}`}
                style={{ top: (1 - fraction) * PLOT_HEIGHT }}
              />
            ))}

            <div className="absolute inset-0 flex items-end gap-2 px-1 sm:gap-4 sm:px-2">
              {data.map((point, index) => {
                const dayTotal = totals[index];
                const height = dayTotal > 0 ? Math.max(3, (dayTotal / scale) * PLOT_HEIGHT) : 0;
                const label = dayLabel(point.date, index === lastIndex);
                return (
                  <div
                    key={point.date}
                    tabIndex={0}
                    aria-label={`${label}: ${naira(dayTotal)}`}
                    className="group relative flex h-full flex-1 flex-col items-center justify-end outline-none"
                  >
                    {dayTotal > 0 && (
                      <span className="mb-1 font-noto text-[10px] tabular-nums text-text/80">{nairaShort(dayTotal)}</span>
                    )}
                    <div
                      className="flex w-full max-w-[56px] flex-col-reverse overflow-hidden rounded-t-md transition-[filter] group-hover:brightness-125 group-focus-visible:brightness-125"
                      style={{ height }}
                    >
                      {SERIES.map((series) => {
                        const value = point[series.key] ?? 0;
                        return value > 0 ? (
                          <div key={series.key} className={series.className} style={{ height: `${(value / dayTotal) * 100}%` }} />
                        ) : null;
                      })}
                    </div>

                    {/* Breakdown on hover / focus */}
                    <div
                      role="tooltip"
                      // Just above the bar, but never higher than the plot, so it stays inside the card.
                      style={{ bottom: Math.min(height + 22, PLOT_HEIGHT - 112) }}
                      className={`pointer-events-none absolute z-10 hidden w-48 rounded-xl border border-gold/25 bg-bg2 p-3 shadow-[0_12px_40px_rgba(0,0,0,.6)] group-hover:block group-focus-visible:block ${
                        index === 0 ? "left-0" : index === lastIndex ? "right-0" : "left-1/2 -translate-x-1/2"
                      }`}
                    >
                      <p className="mb-1.5 font-syne text-xs font-semibold text-text">{fullDate(point.date)}</p>
                      {SERIES.map((series) => (
                        <p key={series.key} className="flex items-center justify-between gap-2 font-noto text-[11px] text-muted">
                          <span className="flex items-center gap-1.5"><span className={`h-2 w-2 rounded-sm ${series.className}`} />{series.label}</span>
                          <span className="tabular-nums text-text">{naira(point[series.key] ?? 0)}</span>
                        </p>
                      ))}
                      <p className="mt-1.5 flex justify-between border-t border-bg4 pt-1.5 font-noto text-[11px] font-semibold text-text">
                        <span>Total</span><span className="tabular-nums">{naira(dayTotal)}</span>
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {weekTotal === 0 && (
              <div className="absolute inset-0 flex items-center justify-center px-4">
                <p className="max-w-md rounded-xl border border-bg4 bg-bg2/90 px-4 py-3 text-center font-noto text-xs text-muted">
                  No verified Paystack payments in the last seven days. Coin gifts and rewards don&apos;t count as revenue.
                </p>
              </div>
            )}
          </div>

          <div className="mt-2 flex gap-2 px-1 sm:gap-4 sm:px-2">
            {data.map((point, index) => (
              <span
                key={point.date}
                className={`flex-1 text-center font-noto text-[10px] ${index === lastIndex ? "font-semibold text-gold" : "text-muted"}`}
              >
                {dayLabel(point.date, index === lastIndex)}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-4 font-noto text-xs text-muted">
        {SERIES.map((series) => (
          <span key={series.key} className="flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-sm ${series.className}`} /> {series.label}
          </span>
        ))}
        <span className="ml-auto text-[10px]">Days are UTC calendar days.</span>
      </div>
    </div>
  );
}

// point.date is a UTC calendar day (YYYY-MM-DD), so it's formatted in UTC: the viewer's own zone
// could shift the weekday for anyone west of UTC.
function dayLabel(date: string, isToday: boolean): string {
  if (isToday) return "Today";
  const d = new Date(date + "T00:00:00Z");
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", timeZone: "UTC" });
}

function fullDate(date: string): string {
  return new Date(date + "T00:00:00Z").toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
}

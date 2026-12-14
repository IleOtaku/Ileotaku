"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Clock, Dices, Loader2, Sparkles, XCircle } from "lucide-react";
import toast from "react-hot-toast";
import { authenticatedJson } from "@/lib/apiClient";
import {
  REFERRAL_CLEARANCE_DAYS, REFERRAL_PURCHASE_WINDOW_DAYS, ROULETTE_PRIZES, ROULETTE_TOTAL_WEIGHT,
} from "@/lib/referralRoulette";

interface SpinRow {
  id: string;
  status: "pending" | "ready" | "spun" | "void";
  friendName: string;
  friendHandle: string;
  unlocksAt: string | null;
  prizeLabel: string | null;
  passUntil: string | null;
  voidReason: string | null;
}
interface RewardsResponse { spins: SpinRow[]; invited: number; passUntil: string | null }
interface SpinResponse { prizeId: string; prizeLabel: string; passFrom: string; passUntil: string }

const COLORS = ["#d4a843", "#3d6b4f", "#c4622d", "#9ecfef", "#f0c96a", "#4e8a64", "#e07840", "#c8e8f8"];
const R = 100;

/** Segments sized by their odds, so the wheel shows the real chances. Angles in degrees from 12 o'clock. */
const SEGMENTS = (() => {
  let start = 0;
  return ROULETTE_PRIZES.map((prize, i) => {
    const sweep = (prize.weight / ROULETTE_TOTAL_WEIGHT) * 360;
    const seg = { prize, start, sweep, mid: start + sweep / 2, color: COLORS[i % COLORS.length] };
    start += sweep;
    return seg;
  });
})();

function point(angle: number, radius = R) {
  const rad = ((angle - 90) * Math.PI) / 180;
  return [R + radius * Math.cos(rad), R + radius * Math.sin(rad)];
}

function arc(start: number, sweep: number) {
  const [x1, y1] = point(start);
  const [x2, y2] = point(start + sweep);
  return `M${R},${R} L${x1},${y1} A${R},${R} 0 ${sweep > 180 ? 1 : 0} 1 ${x2},${y2} Z`;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function ReferralRoulette() {
  const [data, setData] = useState<RewardsResponse | null>(null);
  const [error, setError] = useState("");
  const [spinning, setSpinning] = useState<string | null>(null);
  const [rotation, setRotation] = useState(0);
  const [won, setWon] = useState<(SpinResponse & { startsLater: boolean }) | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const reduceMotion = useMemo(
    () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    [],
  );

  const load = useCallback(() => {
    authenticatedJson<RewardsResponse>("/api/referrals/rewards")
      .then((r) => { setData(r); setLoadedAt(Date.now()); setError(""); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function spin(id: string) {
    if (spinning) return;
    setSpinning(id);
    setWon(null);
    try {
      const result = await authenticatedJson<SpinResponse>("/api/referrals/rewards", { spinId: id });
      const seg = SEGMENTS.find((s) => s.prize.id === result.prizeId) ?? SEGMENTS[0];
      // Land the pointer (12 o'clock) somewhere inside the prize's segment, after a few full turns.
      const jitter = (Math.random() - 0.5) * seg.sweep * 0.6;
      const target = 360 - (seg.mid + jitter);
      setRotation((r) => r - (r % 360) + 360 * (reduceMotion ? 1 : 6) + target);
      window.setTimeout(() => {
        setWon({ ...result, startsLater: Date.parse(result.passFrom) > Date.now() + 60_000 });
        setSpinning(null);
        load();
      }, reduceMotion ? 300 : 4800);
    } catch (e) {
      toast.error((e as Error).message);
      setSpinning(null);
      load();
    }
  }

  const ready = data?.spins.filter((s) => s.status === "ready") ?? [];
  const passActive = !!data?.passUntil && Date.parse(data.passUntil) > loadedAt;

  return (
    <div className="flex flex-col gap-4 border-t border-bg4 pt-4">
      <div>
        <p className="flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <Dices className="h-4 w-4 text-gold" /> Referral roulette
        </p>
        <p className="mt-1 font-noto text-xs text-muted">
          When a friend you invited buys Platinum or Oba within {REFERRAL_PURCHASE_WINDOW_DAYS} days of joining, you get
          a spin. It unlocks once their payment has gone {REFERRAL_CLEARANCE_DAYS} days without a refund. Every prize is
          a Platinum-features pass (ad-free reading, early access, cover styles and the other Platinum perks). Passes
          don&apos;t include Platinum credits.
        </p>
      </div>

      {passActive && (
        <p className="rounded-xl border border-gold/30 bg-gold/10 px-3 py-2 font-noto text-xs text-gold2">
          <Sparkles className="mr-1 inline h-3.5 w-3.5" /> Platinum features until {when(data!.passUntil!)}
        </p>
      )}

      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        <div className="relative h-52 w-52 shrink-0">
          <div className="absolute left-1/2 top-[-6px] z-10 h-0 w-0 -translate-x-1/2 border-x-[9px] border-t-[16px] border-x-transparent border-t-ivory drop-shadow" aria-hidden />
          <svg
            viewBox="0 0 200 200"
            className="h-full w-full rounded-full shadow-lg"
            style={{
              transform: `rotate(${rotation}deg)`,
              transition: reduceMotion ? "transform 0.3s ease-out" : "transform 4.6s cubic-bezier(0.12, 0.8, 0.18, 1)",
            }}
            role="img"
            aria-label="Roulette wheel"
          >
            {SEGMENTS.map((s) => {
              const [tx, ty] = point(s.mid, s.sweep < 20 ? 82 : 66);
              return (
                <g key={s.prize.id}>
                  <path d={arc(s.start, s.sweep)} fill={s.color} stroke="#0c0a07" strokeWidth="1" />
                  <text
                    x={tx} y={ty} fill="#0c0a07" fontSize={s.sweep < 20 ? 7 : 10} fontWeight="700"
                    textAnchor="middle" dominantBaseline="middle"
                    transform={`rotate(${s.mid}, ${tx}, ${ty})`}
                  >
                    {s.prize.id}
                  </text>
                </g>
              );
            })}
            <circle cx={R} cy={R} r="16" fill="#121009" stroke="#d4a843" strokeWidth="2" />
          </svg>
        </div>

        <div className="flex w-full flex-col gap-2">
          {won && (
            <p className="rounded-xl border border-green-500/30 bg-green-500/10 px-3 py-2 font-noto text-sm text-green-400">
              You won {won.prizeLabel} of Platinum features
              {won.startsLater ? `, starting ${when(won.passFrom)}` : ""}. It runs until {when(won.passUntil)}.
            </p>
          )}
          {ready.length > 0 && (
            <button type="button" onClick={() => spin(ready[0].id)} disabled={!!spinning} className="btn-gold justify-center">
              {spinning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Dices className="h-4 w-4" />}
              {spinning ? "Spinning…" : `Spin (${ready.length} ready)`}
            </button>
          )}
          {error && <p className="font-noto text-xs text-red-400">{error}</p>}
          {!data && !error && <p className="font-noto text-xs text-muted"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> Loading your spins…</p>}
          {data && data.spins.length === 0 && (
            <p className="font-noto text-xs text-muted">
              No spins yet. {data.invited > 0 ? `${data.invited} friend${data.invited === 1 ? " has" : "s have"} joined with your link so far.` : "Share your link above to get started."}
            </p>
          )}
          <ul className="flex flex-col gap-1.5">
            {data?.spins.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 rounded-lg bg-bg3 px-3 py-2 font-noto text-xs">
                <span className="truncate text-text">
                  {s.friendName}{s.friendHandle ? <span className="text-muted"> @{s.friendHandle}</span> : null}
                </span>
                <span className="shrink-0 text-muted">
                  {s.status === "ready" && <span className="text-gold2">Ready to spin</span>}
                  {s.status === "pending" && s.unlocksAt && <><Clock className="mr-1 inline h-3 w-3" />Unlocks {when(s.unlocksAt)}</>}
                  {s.status === "spun" && <span className="text-green-400">Won {s.prizeLabel ?? "a pass"}</span>}
                  {s.status === "void" && <span title={s.voidReason ?? ""}><XCircle className="mr-1 inline h-3 w-3" />{s.voidReason ?? "Cancelled"}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <details className="rounded-xl bg-bg3 px-3 py-2">
        <summary className="cursor-pointer font-noto text-xs text-muted">Odds</summary>
        <table className="mt-2 w-full font-noto text-xs">
          <tbody>
            {ROULETTE_PRIZES.map((p) => (
              <tr key={p.id} className="border-t border-bg4">
                <td className="py-1 text-text">{p.label} of Platinum features</td>
                <td className="py-1 text-right text-muted">{Math.round((p.weight / ROULETTE_TOTAL_WEIGHT) * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 font-noto text-[11px] text-muted">
          One spin per friend. If you already have Platinum, Oba or a pass, the new pass starts when that ends.
        </p>
      </details>
    </div>
  );
}

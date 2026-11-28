"use client";

import { Avatar } from "@/components/ui/Avatar";
import { formatKobo } from "@/lib/earningsConfig";
import { LINE_STATUS_STYLE, RUN_STATUS_STYLE, liveLines } from "@/lib/payouts";
import type { PayoutLine, PayoutRun } from "@/types";

export { RUN_STATUS_STYLE };

export function LineStatusBadge({ line }: { line: PayoutLine }) {
  const s = LINE_STATUS_STYLE[line.status];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-1 font-syne text-[11px] font-semibold ${s.className}`}>{s.label}</span>;
}

export function RunStatusBadge({ run }: { run: Pick<PayoutRun, "status"> }) {
  const s = RUN_STATUS_STYLE[run.status];
  return <span className={`whitespace-nowrap rounded-full px-3 py-1 font-syne text-[11px] font-semibold ${s.className}`}>{s.label}</span>;
}

/** Read-only view of a server-built payout run: who is paid, how much, and every line's state,
 * plus the creators who are owed money but were held back (and why). */
export default function PayoutBreakdownTable({ run }: { run: PayoutRun }) {
  const lines = run.lines;
  const live = liveLines(run);
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto rounded-xl border border-bg4">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead>
            <tr className="border-b border-bg4 bg-bg3">
              {["Creator", "Bank", "Amount", "Status"].map((h) => (
                <th key={h} className="p-2.5 font-syne text-[11px] font-semibold uppercase tracking-wide text-muted">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr><td colSpan={4} className="p-4 text-center font-noto text-xs text-muted">Nobody in this run.</td></tr>
            )}
            {lines.map((l) => (
              <tr key={l.uid} className={`border-b border-bg4 last:border-0 ${l.status === "released" ? "opacity-60" : ""}`}>
                <td className="p-2.5">
                  <div className="flex items-center gap-2.5">
                    <Avatar uid={l.uid} photoURL={l.photoURL} displayName={l.displayName} size={28} />
                    <div className="min-w-0">
                      <p className="truncate font-syne text-xs font-semibold text-text">{l.displayName}</p>
                      {l.handle && <p className="truncate font-noto text-[11px] text-muted">@{l.handle}</p>}
                    </div>
                  </div>
                </td>
                <td className="p-2.5 font-noto text-xs text-text">
                  {l.bankName || "—"} {l.accountLast4 ? `••${l.accountLast4}` : ""}
                  {l.accountName && <p className="text-[10px] text-muted">{l.accountName}</p>}
                </td>
                <td className="p-2.5 font-syne text-xs font-bold text-gold">{formatKobo(l.amountKobo)}</td>
                <td className="p-2.5">
                  <LineStatusBadge line={l} />
                  {l.failureReason && <p className="mt-0.5 max-w-[220px] text-[10px] text-red-400">{l.failureReason}</p>}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-bg3">
              <td colSpan={4} className="p-3 font-noto text-xs text-text">
                <span className="mr-5">Creators: <strong>{live.length}</strong></span>
                <span className="mr-5">Total: <strong className="text-gold">{formatKobo(run.totalKobo)}</strong></span>
                <span>Est. transfer fees (platform-paid): <strong>{formatKobo(run.estimatedFeesKobo)}</strong></span>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {(run.held?.length ?? 0) > 0 && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/[0.06] p-3">
          <p className="font-syne text-xs font-semibold text-red-300">Owed but held back ({run.held.length}) — their balances stay owed and roll over</p>
          <ul className="mt-2 flex flex-col gap-1">
            {run.held.map((h) => (
              <li key={h.uid} className="flex flex-wrap justify-between gap-2 font-noto text-xs text-text">
                <span>{h.displayName} — <span className="text-muted">{h.reason}</span></span>
                <span className="font-semibold">{formatKobo(h.availableKobo)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {run.belowMinimumCount > 0 && (
        <p className="font-noto text-xs text-muted">
          {run.belowMinimumCount} creator{run.belowMinimumCount === 1 ? "" : "s"} below the {formatKobo(run.minimumPayoutKobo)} minimum
          ({formatKobo(run.belowMinimumKobo)} in total) roll over to the next run.
        </p>
      )}
      {run.warnings?.map((w) => (
        <p key={w} className="rounded-xl bg-gold/10 p-3 font-noto text-xs text-gold">{w}</p>
      ))}
      {run.reviewRequired && <p className="rounded-xl bg-red-500/10 p-3 font-noto text-xs text-red-300">Needs review: {run.reviewRequired}</p>}
    </div>
  );
}

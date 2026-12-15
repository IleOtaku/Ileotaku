"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { ChevronRight, Loader2, RefreshCw, Send, TriangleAlert } from "lucide-react";
import { Modal, Skeleton } from "@/components/ui";
import PayoutBreakdownTable, { RunStatusBadge } from "@/components/admin/PayoutBreakdownTable";
import PayoutSwitchCard from "@/components/admin/PayoutSwitchCard";
import { useAuth } from "@/hooks/useAuth";
import { formatKobo, formatNGN, periodLabel } from "@/lib/earningsConfig";
import { getPayoutSettings, payoutAction, subscribeToLegacyPayoutRuns, subscribeToPayoutRuns } from "@/lib/payouts";
import type { LegacyPayoutRun, PayoutRun } from "@/types";

/** Accountant → Payout Runs: prepare a run from creator balances (the server decides who is paid
 * and how much), cancel it while it awaits approval, check in-flight transfers, and browse history. */
export default function PayoutHistoryTab() {
  const { user } = useAuth();
  const [runs, setRuns] = useState<PayoutRun[] | null>(null);
  const [legacy, setLegacy] = useState<LegacyPayoutRun[]>([]);
  const [settings, setSettings] = useState<{ payoutsEnabled: boolean; minimumPayoutKobo: number } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<"prepare" | "cancel" | "reconcile" | null>(null);

  useEffect(() => subscribeToPayoutRuns(setRuns), []);
  useEffect(() => subscribeToLegacyPayoutRuns(setLegacy), []);
  useEffect(() => {
    if (user) getPayoutSettings(user).then(setSettings).catch(() => setSettings(null));
  }, [user]);

  const open = runs?.find((r) => ["preparing", "pending_approval", "sending"].includes(r.status)) ?? null;
  const selected = runs?.find((r) => r.id === selectedId) ?? null;

  async function act(kind: "prepare" | "cancel" | "reconcile", runId?: string) {
    if (!user) return;
    setBusy(kind);
    try {
      const { run } = await payoutAction(user, kind, runId, kind === "prepare" ? notes : "Cancelled by finance");
      if (kind === "prepare") {
        setNotes("");
        toast.success(run.status === "pending_approval"
          ? `Prepared: ${run.creatorCount} creators, ${formatKobo(run.totalKobo)}. Super Admins have been notified.`
          : "Nobody is payable yet — nothing was reserved.");
        setSelectedId(run.id);
      } else {
        toast.success(kind === "cancel" ? "Run cancelled — balances released." : "Statuses refreshed from Paystack.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  }

  if (runs === null) return <Skeleton className="h-40 w-full rounded-2xl" />;

  return (
    <div className="flex flex-col gap-5">
      <PayoutSwitchCard onChange={(enabled) => setSettings((previous) => (previous ? { ...previous, payoutsEnabled: enabled } : previous))} />
      {settings && !settings.payoutsEnabled && (
        <p className="flex items-start gap-2 rounded-xl border border-gold/40 bg-gold/10 p-3 font-noto text-xs text-gold">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          Sending is switched off. You can still prepare runs to check the numbers; cancel them afterwards to release the balances.
        </p>
      )}

      {open ? (
        <section className="rounded-2xl border border-gold/40 bg-gold/[0.06] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="flex items-center gap-2 font-syne text-sm font-semibold text-text">Open run <RunStatusBadge run={open} /></p>
              <p className="font-noto text-xs text-muted">{open.creatorCount} creators · {formatKobo(open.totalKobo)} · waiting for a Super Admin</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setSelectedId(open.id)} className="btn-ghost text-sm">View</button>
              {(open.status === "pending_approval" || open.status === "preparing") && (
                <button type="button" onClick={() => act("cancel", open.id)} disabled={busy !== null} className="btn-ghost flex items-center gap-1.5 text-sm text-clay2 disabled:opacity-40">
                  {busy === "cancel" && <Loader2 className="h-4 w-4 animate-spin" />} Cancel run
                </button>
              )}
            </div>
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <h3 className="font-syne text-sm font-semibold text-text">Prepare a payout run</h3>
          <p className="mt-1 font-noto text-xs text-muted">
            The server closes any finished Platinum month, then reserves the full balance of every creator owed {settings ? formatKobo(settings.minimumPayoutKobo) : "the minimum"} or more
            who has a verified bank account. Everyone else stays owed and rolls over.
          </p>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={1000} placeholder="Notes for the Super Admin (optional)" aria-label="Notes for the Super Admin" className="input-base mt-3 w-full resize-none text-sm" />
          <button type="button" onClick={() => act("prepare")} disabled={busy !== null} className="btn-primary mt-3 flex items-center gap-2 text-sm disabled:opacity-40">
            {busy === "prepare" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Prepare run for approval
          </button>
        </section>
      )}

      <section>
        <h3 className="mb-3 font-syne text-sm font-semibold text-text">History</h3>
        {runs.length === 0 && legacy.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-muted2 p-8 text-center font-noto text-sm text-muted">No payout runs yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {runs.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setSelectedId(r.id)} className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-bg4 bg-bg2 px-5 py-4 text-left transition-colors hover:border-gold/40">
                  <div>
                    <p className="font-syne text-sm font-semibold text-text">{new Date(r.preparedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</p>
                    <p className="font-noto text-xs text-muted">{r.creatorCount} creator{r.creatorCount === 1 ? "" : "s"} · prepared by {r.preparedByName ?? "finance"}{r.approvedByName ? ` · approved by ${r.approvedByName}` : ""}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-cinzel text-lg text-gold">{formatKobo(r.totalKobo)}</span>
                    <RunStatusBadge run={r} />
                    <ChevronRight className="h-4 w-4 text-muted" />
                  </div>
                </button>
              </li>
            ))}
            {legacy.map((r) => (
              <li key={`legacy-${r.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-bg4 bg-bg2/60 px-5 py-4">
                <div>
                  <p className="font-syne text-sm font-semibold text-text">{periodLabel(r.period)} <span className="ml-1 rounded-full bg-bg4 px-2 py-0.5 text-[10px] text-muted">legacy</span></p>
                  <p className="font-noto text-xs text-muted">{r.totalCreators} creators · pre-ledger system · {r.status}{r.lastError ? ` · ${r.lastError}` : ""}</p>
                </div>
                <span className="font-cinzel text-lg text-muted">{formatNGN(r.totalAmountNGN)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Modal open={!!selected} onClose={() => setSelectedId(null)} title="Payout run" widthClass="sm:max-w-4xl">
        {selected && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <RunStatusBadge run={selected} />
              {selected.approvedAt && <span className="font-noto text-xs text-muted">Approved {new Date(selected.approvedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>}
              {selected.decisionNote && <span className="font-noto text-xs text-clay2">{selected.decisionNote}</span>}
            </div>
            {selected.notes && <p className="rounded-xl bg-bg3 p-3 font-noto text-xs text-text"><span className="font-semibold text-muted">Notes: </span>{selected.notes}</p>}
            {selected.lastError && <p className="rounded-xl bg-red-500/10 p-3 font-noto text-xs text-red-300">{selected.lastError}</p>}
            <PayoutBreakdownTable run={selected} />
            {selected.lines.some((l) => l.status === "processing") && (
              <button type="button" onClick={() => act("reconcile", selected.id)} disabled={busy !== null} className="btn-ghost flex w-fit items-center gap-1.5 text-sm disabled:opacity-40">
                {busy === "reconcile" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Check status with Paystack
              </button>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

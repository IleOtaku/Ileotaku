"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, RefreshCw, TriangleAlert, Wallet } from "lucide-react";
import { Modal } from "@/components/ui";
import PayoutBreakdownTable, { RunStatusBadge } from "@/components/admin/PayoutBreakdownTable";
import { useAuth } from "@/hooks/useAuth";
import { formatKobo, formatNGN } from "@/lib/earningsConfig";
import { callApi, payoutAction } from "@/lib/payouts";
import type { PayoutRun } from "@/types";

/** Super Admin review of a server-built payout run: the frozen breakdown, live Paystack balance
 * against total + transfer fees, and Approve & Send / Reject. In-flight runs get "Check status".
 * The server enforces every rule shown here (two people, kill switch, balance, bank holds). */
export default function PayoutReviewModal({ run, payoutsEnabled, onClose }: { run: PayoutRun | null; payoutsEnabled: boolean; onClose: () => void }) {
  const { user } = useAuth();
  // Keyed by run so a stale balance never shows against another run. The parent remounts this
  // modal per run (key={run.id}), which also resets the confirm/reject form state.
  const [balance, setBalance] = useState<{ runId: string; ngn: number | null } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"send" | "reject" | "reconcile" | null>(null);
  const runId = run?.id;

  useEffect(() => {
    if (!runId || !user) return;
    let cancelled = false;
    callApi<{ balanceNGN: number }>(user, "/api/paystack/balance")
      .then((res) => { if (!cancelled) setBalance({ runId, ngn: res.balanceNGN }); })
      .catch(() => { if (!cancelled) setBalance({ runId, ngn: null }); });
    return () => { cancelled = true; };
  }, [runId, user]);

  if (!run) return null;
  const balanceNGN = balance?.runId === run.id ? balance.ngn : undefined;
  const neededKobo = run.totalKobo + run.estimatedFeesKobo;
  const insufficient = typeof balanceNGN === "number" && Math.round(balanceNGN * 100) < neededKobo;
  const ownRun = !!user && run.preparedBy === user.uid;
  const pending = run.status === "pending_approval";
  const inFlight = run.status === "processing" || run.status === "sending" || run.lines.some((l) => l.status === "processing");

  async function act(kind: "send" | "reject" | "reconcile") {
    if (!user || !run) return;
    if (kind === "reject" && note.trim().length < 3) {
      toast.error("Tell finance why you're rejecting it.");
      return;
    }
    setBusy(kind);
    try {
      const { run: updated } = await payoutAction(user, kind, run.id, note);
      const paid = updated.lines.filter((l) => l.status === "paid" || l.status === "processing").length;
      const failed = updated.lines.filter((l) => l.status === "failed" || l.status === "reversed").length;
      toast.success(
        kind === "send" ? `Sent to ${paid} creator${paid === 1 ? "" : "s"}${failed ? ` — ${failed} failed and were returned to their balances` : ""}.`
          : kind === "reject" ? "Rejected — reservations released."
          : "Statuses refreshed from Paystack."
      );
      if (kind !== "reconcile") onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That didn't work.");
      setConfirming(false);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open={!!run} onClose={busy ? () => {} : onClose} title="Review payout run" widthClass="sm:max-w-4xl">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <RunStatusBadge run={run} />
          <span className="font-noto text-xs text-muted">
            Prepared by {run.preparedByName ?? "finance"} · {new Date(run.preparedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl bg-bg3 p-3">
            <p className="font-noto text-[11px] text-muted">To send</p>
            <p className="font-cinzel text-xl text-gold">{formatKobo(run.totalKobo)}</p>
            <p className="font-noto text-[10px] text-muted">+ {formatKobo(run.estimatedFeesKobo)} transfer fees</p>
          </div>
          <div className="rounded-xl bg-bg3 p-3">
            <p className="font-noto text-[11px] text-muted">Creators</p>
            <p className="font-cinzel text-xl text-text">{run.creatorCount}</p>
          </div>
          <div className={`rounded-xl p-3 ${insufficient ? "bg-red-500/15" : "bg-bg3"}`}>
            <p className="flex items-center gap-1 font-noto text-[11px] text-muted"><Wallet className="h-3 w-3" /> Paystack balance (live)</p>
            <p className={`font-cinzel text-xl ${insufficient ? "text-red-400" : "text-text"}`}>
              {balanceNGN === undefined ? <Loader2 className="h-5 w-5 animate-spin text-muted" /> : balanceNGN === null ? "Unavailable" : formatNGN(balanceNGN)}
            </p>
          </div>
        </div>

        {!payoutsEnabled && pending && (
          <p className="flex items-start gap-2 rounded-xl border border-gold/40 bg-gold/10 p-3 font-noto text-xs text-gold">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            Payouts are switched off on the server (CREATOR_PAYOUTS_ENABLED). You can review and reject runs, but nothing can be sent until the release checklist in docs/creator-ledger.md is complete.
          </p>
        )}
        {insufficient && pending && (
          <p className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3 font-noto text-xs text-red-300">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            Top up Paystack first: this run needs {formatKobo(neededKobo)} including transfer fees. Sending is refused until the balance covers it.
          </p>
        )}
        {ownRun && pending && (
          <p className="rounded-xl border border-gold/40 bg-gold/10 p-3 font-noto text-xs text-gold">You prepared this run, so another Super Admin has to approve it.</p>
        )}
        {run.notes && <p className="rounded-xl bg-bg3 p-3 font-noto text-xs text-text"><span className="font-semibold text-muted">Finance notes: </span>{run.notes}</p>}
        {run.lastError && <p className="rounded-xl bg-red-500/10 p-3 font-noto text-xs text-red-300">{run.lastError}</p>}

        <PayoutBreakdownTable run={run} />

        {inFlight && (
          <button type="button" onClick={() => act("reconcile")} disabled={busy !== null} className="btn-ghost flex w-fit items-center gap-1.5 text-sm disabled:opacity-40">
            {busy === "reconcile" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Check status with Paystack
          </button>
        )}

        {pending && (rejecting ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="reject-note" className="font-syne text-xs font-semibold text-muted">Why are you rejecting it? (finance sees this)</label>
            <textarea id="reject-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={600} className="input-base w-full resize-none text-sm" />
            <div className="flex gap-2">
              <button type="button" onClick={() => act("reject")} disabled={busy !== null} className="btn-primary flex items-center gap-1.5 text-sm disabled:opacity-40">
                {busy === "reject" && <Loader2 className="h-4 w-4 animate-spin" />} Reject run
              </button>
              <button type="button" onClick={() => setRejecting(false)} className="btn-ghost text-sm">Back</button>
            </div>
          </div>
        ) : confirming ? (
          <div className="flex flex-col gap-3 rounded-xl border border-gold/40 bg-gold/10 p-4">
            <p className="font-noto text-sm text-text">
              Send <strong className="text-gold">{formatKobo(run.totalKobo)}</strong> to <strong>{run.creatorCount}</strong> creators through Paystack? Bank transfers can&apos;t be recalled once sent.
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => act("send")} disabled={busy !== null || insufficient} className="btn-primary flex items-center gap-1.5 text-sm disabled:opacity-40">
                {busy === "send" && <Loader2 className="h-4 w-4 animate-spin" />} Yes, send payouts
              </button>
              <button type="button" onClick={() => setConfirming(false)} disabled={busy !== null} className="btn-ghost text-sm">Go back</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => setRejecting(true)} className="btn-ghost text-sm">Reject</button>
            <button type="button" onClick={() => setConfirming(true)} disabled={insufficient || ownRun || !payoutsEnabled} className="btn-primary text-sm disabled:opacity-40">
              Approve &amp; Send
            </button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

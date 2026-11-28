"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { formatKobo } from "@/lib/earningsConfig";
import { decideAdjustment, getAdjustments, getPayoutSettings, subscribeToPayoutRuns } from "@/lib/payouts";
import { RunStatusBadge } from "./PayoutBreakdownTable";
import PayoutReviewModal from "./PayoutReviewModal";
import type { LedgerAdjustment, PayoutRun } from "@/types";

/** Super Admin Overview: payout runs waiting for approval or still in transfer, and ledger
 * adjustments waiting for a second person. Renders nothing when there's nothing to act on. */
export default function PendingPayoutCard() {
  const { user } = useAuth();
  const [runs, setRuns] = useState<PayoutRun[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [adjustments, setAdjustments] = useState<LedgerAdjustment[]>([]);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null);

  useEffect(() => subscribeToPayoutRuns(setRuns, 10), []);

  const loadAdjustments = useCallback(() => {
    if (!user) return;
    getAdjustments(user).then((r) => setAdjustments(r.adjustments.filter((a) => a.status === "pending"))).catch(() => setAdjustments([]));
  }, [user]);

  useEffect(() => {
    if (!user) return;
    getPayoutSettings(user).then((r) => setEnabled(r.payoutsEnabled)).catch(() => setEnabled(false));
    loadAdjustments();
  }, [user, loadAdjustments]);

  async function decide(adj: LedgerAdjustment, approve: boolean) {
    if (!user) return;
    setDeciding(adj.id);
    try {
      await decideAdjustment(user, adj.id, approve);
      toast.success(approve ? "Adjustment posted to the creator's ledger." : "Adjustment rejected.");
      loadAdjustments();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't decide this adjustment.");
    } finally {
      setDeciding(null);
    }
  }

  const actionable = runs.filter((r) => r.status === "pending_approval" || r.status === "processing" || r.status === "sending");
  const reviewing = runs.find((r) => r.id === reviewingId) ?? null;
  if (actionable.length === 0 && adjustments.length === 0 && !reviewing) return null;

  return (
    <>
      {actionable.map((run) => (
        <div key={run.id} className="mb-6 rounded-2xl border border-gold/50 bg-gold/[0.07] p-5">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="font-cinzel text-lg text-gold">{run.status === "pending_approval" ? "💰 Payout approval required" : "💸 Payout in transfer"}</h3>
            <RunStatusBadge run={run} />
          </div>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
            <div className="font-noto text-sm text-text">
              <p><span className="text-muted">Creators:</span> {run.creatorCount}</p>
              <p><span className="text-muted">Total:</span> <strong className="text-gold">{formatKobo(run.totalKobo)}</strong></p>
              <p className="text-xs text-muted">Prepared by {run.preparedByName ?? "finance"} · {new Date(run.preparedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</p>
            </div>
            <button type="button" onClick={() => setReviewingId(run.id)} className="btn-primary text-sm">
              {run.status === "pending_approval" ? "Review & Approve" : "View / Check status"}
            </button>
          </div>
        </div>
      ))}

      {adjustments.length > 0 && (
        <div className="mb-6 rounded-2xl border border-plat/40 bg-plat/[0.06] p-5">
          <h3 className="font-cinzel text-lg text-plat">Ledger adjustments awaiting a second approver</h3>
          <ul className="mt-3 flex flex-col gap-2">
            {adjustments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-bg3 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-syne text-sm font-semibold text-text">
                    {a.displayName ?? a.uid}: <span className={a.amountKobo < 0 ? "text-red-400" : "text-green2"}>{a.amountKobo > 0 ? "+" : ""}{formatKobo(a.amountKobo)}</span>
                  </p>
                  <p className="font-noto text-xs text-muted">{a.reason}</p>
                  <p className="font-noto text-[10px] text-muted2">Proposed by {a.proposedByName ?? a.proposedBy}</p>
                </div>
                <div className="flex gap-2">
                  {user?.uid === a.proposedBy ? (
                    <span className="font-noto text-xs text-muted">Needs another Super Admin</span>
                  ) : (
                    <>
                      <button type="button" onClick={() => decide(a, false)} disabled={deciding !== null} className="btn-ghost text-xs">Reject</button>
                      <button type="button" onClick={() => decide(a, true)} disabled={deciding !== null} className="btn-primary flex items-center gap-1 text-xs">
                        {deciding === a.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Approve
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <PayoutReviewModal key={reviewing?.id ?? "none"} run={reviewing} payoutsEnabled={enabled} onClose={() => setReviewingId(null)} />
    </>
  );
}

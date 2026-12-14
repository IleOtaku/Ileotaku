"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { AlertTriangle, CheckCircle2, Clock, Loader2, RefreshCw, Search } from "lucide-react";
import { authenticatedJson } from "@/lib/apiClient";
import { formatKobo } from "@/lib/earningsConfig";

interface Issue {
  kind: "dispute" | "refund";
  id: string;
  reference: string;
  amountKobo: number;
  state: string;
  uid: string | null;
  chargeKind: string | null;
  dueAt: string | null;
  at: string | null;
  needsReconciling: boolean;
  buyer: { displayName: string; handle: string | null; coinsFrozen: boolean } | null;
}

interface Payment {
  reference: string;
  amountNGN: number;
  category: string | null;
  at: string;
  uid: string | null;
  buyer: Issue["buyer"];
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/**
 * Card disputes and refunds (lib/server/handlePaystackDispute.ts, handlePaystackRefund.ts).
 * Answer open disputes in Paystack before the deadline. Once one is lost, or a refund has gone
 * through, reconcile it by hand: remove unspent coins, claw back creator earnings with a ledger
 * adjustment (they're still inside the 31-day hold), revoke a disputed membership. Then mark it
 * reconciled here, which lifts the buyer's coin freeze when nothing else is outstanding.
 */
export default function PaymentIssuesTab({ canReconcile = false }: { canReconcile?: boolean }) {
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await authenticatedJson<{ issues: Issue[]; payments?: Payment[] }>("/api/admin/payment-issues");
      setIssues(r.issues);
      setPayments(r.payments ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't load payment issues.");
      setIssues([]);
    }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once from the server on mount
  useEffect(() => { void load(); }, [load]);

  // The webhook is the normal path; this catches a refund whose webhook never arrived.
  async function checkPaystack() {
    setChecking(true);
    try {
      const r = await authenticatedJson<{ checked: number; unmatched: number }>("/api/admin/payment-issues", { action: "sync" });
      toast.success(r.checked === 0 ? "Paystack has no refunds on record." : `Checked ${r.checked} refund${r.checked === 1 ? "" : "s"} on Paystack.${r.unmatched ? ` ${r.unmatched} couldn't be matched to a payment.` : ""}`);
      setIssues(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't check Paystack.");
    } finally {
      setChecking(false);
    }
  }

  // For a refund made in the Paystack dashboard that the site never heard about (e.g. while the
  // webhook was off). Takes it off the revenue figures; coins are dealt with separately.
  async function markRefunded(p: Payment) {
    const note = window.prompt(`Mark ₦${p.amountNGN.toLocaleString()} (${p.reference}) as refunded in Paystack? Only do this if Paystack shows it refunded. Say what happened, e.g. "Refunded in Paystack on 5 Nov; coins cleared by the reset".`, "");
    if (note === null) return;
    if (!note.trim()) { toast.error("Say what happened (kept on record)."); return; }
    setBusy(`payment:${p.reference}`);
    try {
      await authenticatedJson("/api/admin/payment-issues", { action: "mark_refunded", reference: p.reference, note: note.trim() });
      toast.success("Marked refunded. Revenue figures no longer count it.");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setBusy(null);
    }
  }

  async function reconcile(i: Issue) {
    const note = window.prompt(`Mark ${i.kind === "dispute" ? "this lost dispute" : "this refund"} (${formatKobo(i.amountKobo)}, ${i.reference}) as reconciled? Say what you did, e.g. "Removed 300 unspent coins; clawed back ₦420 from @creator (adjustment 12)".`, "");
    if (note === null) return;
    if (!note.trim()) { toast.error("Say what you did (kept on record)."); return; }
    setBusy(`${i.kind}:${i.id}`);
    try {
      const r = await authenticatedJson<{ coinsUnfrozen: boolean }>("/api/admin/payment-issues", { action: "reconcile", kind: i.kind, id: i.id, note: note.trim() });
      toast.success(r.coinsUnfrozen ? "Reconciled. Their coins are unlocked." : "Reconciled.");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setBusy(null);
    }
  }

  const open = issues?.filter((i) => i.kind === "dispute" && i.state === "open") ?? [];
  const toReconcile = issues?.filter((i) => i.needsReconciling) ?? [];
  const inProgress = issues?.filter((i) => i.kind === "refund" && !i.needsReconciling) ?? [];

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-5" data-testid="payment-issues">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 font-syne text-sm font-semibold text-text"><AlertTriangle className="h-4 w-4 text-gold" /> Payment issues</h3>
          <p className="mt-1 max-w-2xl font-noto text-xs leading-relaxed text-muted">
            Card disputes and refunds. Answer open disputes in the Paystack dashboard before the deadline, or they&apos;re lost automatically.
            The buyer&apos;s coins are frozen meanwhile. When a dispute is lost or a refund goes through, deal with it by hand (remove unspent coins,
            claw back creator earnings with a ledger adjustment while they&apos;re still on hold, revoke a disputed membership), then mark it reconciled.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost text-xs" onClick={() => { setIssues(null); void load(); }}><RefreshCw className="h-3.5 w-3.5" /> Refresh</button>
          <button type="button" className="btn-ghost text-xs" disabled={checking} onClick={checkPaystack} title="Pull refunds from Paystack in case a webhook was missed">
            {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />} Check Paystack
          </button>
        </div>
      </div>

      {issues === null ? (
        <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>
      ) : issues.length === 0 ? (
        <p className="flex items-center gap-2 font-noto text-sm text-muted"><CheckCircle2 className="h-4 w-4 text-green2" /> No open disputes or refunds to reconcile. If you refunded someone and it isn&apos;t here, tap Check Paystack.</p>
      ) : (
        <>
          {open.length > 0 && (
            <div>
              <p className="mb-2 font-syne text-xs font-semibold text-red-300">Open disputes: answer in Paystack ({open.length})</p>
              <ul className="flex flex-col gap-2">
                {open.map((i) => (
                  <li key={`${i.kind}:${i.id}`} className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 font-noto text-xs">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-semibold text-text">{formatKobo(i.amountKobo)} · {i.chargeKind ?? "payment"} · {i.reference}</span>
                      {i.dueAt && <span className="font-semibold text-red-300">Reply by {when(i.dueAt)}</span>}
                    </div>
                    <Buyer issue={i} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {inProgress.length > 0 && (
            <div>
              <p className="mb-2 font-syne text-xs font-semibold text-muted">Refunds in progress at Paystack ({inProgress.length})</p>
              <ul className="flex flex-col gap-2">
                {inProgress.map((i) => (
                  <li key={`${i.kind}:${i.id}`} className="rounded-xl bg-bg3 p-3 font-noto text-xs">
                    <p className="flex items-center gap-1.5 font-semibold text-text">
                      <Clock className="h-3.5 w-3.5 text-muted" /> Refund {i.state} · {formatKobo(i.amountKobo)} · {i.chargeKind ?? "payment"} · {i.reference}
                    </p>
                    <p className="text-muted">{when(i.at)} · The buyer&apos;s coins stay frozen. It moves to &quot;To reconcile&quot; once Paystack processes it.</p>
                    <Buyer issue={i} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {toReconcile.length > 0 && (
            <div>
              <p className="mb-2 font-syne text-xs font-semibold text-gold2">To reconcile ({toReconcile.length})</p>
              <ul className="flex flex-col gap-2">
                {toReconcile.map((i) => (
                  <li key={`${i.kind}:${i.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-bg3 p-3 font-noto text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-text">
                        {i.kind === "dispute" ? "Lost dispute" : "Refund"} · {formatKobo(i.amountKobo)} · {i.chargeKind ?? "payment"} · {i.reference}
                      </p>
                      <p className="text-muted">{when(i.at)}</p>
                      <Buyer issue={i} />
                    </div>
                    {canReconcile ? (
                      <button type="button" disabled={!!busy} onClick={() => reconcile(i)} className="btn-ghost text-xs">
                        {busy === `${i.kind}:${i.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Mark reconciled
                      </button>
                    ) : (
                      <span className="text-muted">A super admin reconciles this</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {payments.length > 0 && (
        <details className="rounded-xl border border-bg4 p-3">
          <summary className="cursor-pointer font-syne text-xs font-semibold text-text">
            Payments with no refund on record ({payments.length})
          </summary>
          <p className="mt-2 font-noto text-xs text-muted">
            Refunded one in the Paystack dashboard and it still counts as revenue? Tap Check Paystack first. If it&apos;s still here, mark it refunded.
          </p>
          <ul className="mt-2 flex flex-col gap-2">
            {payments.map((p) => (
              <li key={p.reference} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-bg3 p-3 font-noto text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-text">₦{p.amountNGN.toLocaleString()} · {p.category ?? "payment"} · <span className="break-all">{p.reference}</span></p>
                  <p className="text-muted">{when(p.at)}</p>
                  {p.uid && (
                    <p className="text-muted">
                      Buyer: <Link href={`/profile/${p.uid}`} target="_blank" className="text-gold hover:underline">{p.buyer?.displayName ?? p.uid}</Link>
                      {p.buyer?.handle ? ` @${p.buyer.handle}` : ""}
                    </p>
                  )}
                </div>
                {canReconcile && (
                  <button type="button" disabled={!!busy} onClick={() => markRefunded(p)} className="btn-ghost px-3 py-1.5 text-xs">
                    {busy === `payment:${p.reference}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Mark refunded
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Buyer({ issue }: { issue: Issue }) {
  if (!issue.uid) return <p className="mt-1 text-muted">Buyer unknown (charge not on record)</p>;
  return (
    <p className="mt-1 text-muted">
      Buyer: <Link href={`/profile/${issue.uid}`} target="_blank" className="text-gold hover:underline">{issue.buyer?.displayName ?? issue.uid}</Link>
      {issue.buyer?.handle ? ` @${issue.buyer.handle}` : ""}
      {issue.buyer?.coinsFrozen ? " · coins frozen" : ""}
    </p>
  );
}

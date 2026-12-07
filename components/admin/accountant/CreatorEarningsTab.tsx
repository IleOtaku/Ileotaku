"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { Crown, Loader2, RefreshCw, Search } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Modal, Skeleton } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { MAX_ADJUSTMENT_KOBO, MIN_PAYOUT_KOBO, formatKobo, periodLabel, recentPeriods } from "@/lib/earningsConfig";
import { ENTRY_LABEL, callApi, getAdjustments, getCreatorBalances, getCreatorLedger, proposeAdjustment, type BalanceRow } from "@/lib/payouts";
import type { LedgerAdjustment } from "@/types";

type Ledger = Awaited<ReturnType<typeof getCreatorLedger>>;

interface PoolStatus {
  period: string;
  close: null | { status: string; recognisedKobo?: number; netKobo?: number; creditsPaidKobo?: number; creditsUsed?: number; animationPaidKobo?: number; episodeWatches?: number; platformKeptKobo?: number; allocatedKobo?: number; unallocatedKobo?: number; excludedRefundKobo?: number; creatorCount?: number; readCount?: number; subscriberCount?: number; closedAt?: string };
  preview: { recognisedKobo: number; subscriberCount: number; creditsUsed?: number; creditsPaidKobo?: number };
  closableAt: string;
}

/** Platinum pool: per-month status, live preview, and the explicit "close month" action. */
function PlatinumPoolCard() {
  const { user } = useAuth();
  const periods = useMemo(() => recentPeriods(6), []);
  const [period, setPeriod] = useState(periods[1]);
  const [reloads, setReloads] = useState(0);
  // Keyed by period (and reload count) so switching months never shows the previous month.
  const [loaded, setLoaded] = useState<{ key: string; status: PoolStatus | null; closable: boolean } | null>(null);
  const [closing, setClosing] = useState(false);
  const key = `${period}:${reloads}`;

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    callApi<PoolStatus>(user, `/api/admin/platinum-pool?period=${period}`)
      .then((status) => { if (!cancelled) setLoaded({ key, status, closable: Date.now() >= Date.parse(status.closableAt) }); })
      .catch(() => { if (!cancelled) setLoaded({ key, status: null, closable: false }); });
    return () => { cancelled = true; };
  }, [user, period, key]);

  const status = loaded?.key === key ? loaded.status : undefined;
  const closable = loaded?.key === key ? loaded.closable : false;

  async function close() {
    if (!user) return;
    setClosing(true);
    try {
      await callApi(user, "/api/admin/platinum-pool", { method: "POST", body: { period } });
      toast.success(`${periodLabel(period)} closed — creator shares posted.`);
      setReloads((n) => n + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't close this month.");
    } finally {
      setClosing(false);
    }
  }

  const closed = status?.close?.status === "closed";
  return (
    <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-syne text-sm font-semibold text-text"><Crown className="h-4 w-4 text-plat" /> Platinum month</h3>
        <select value={period} onChange={(e) => setPeriod(e.target.value)} className="input-base text-xs" aria-label="Platinum month">
          {periods.map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
        </select>
      </div>
      {status === undefined ? <Skeleton className="mt-4 h-16 w-full rounded-xl" /> : status === null ? (
        <p className="mt-4 font-noto text-xs text-clay2">Couldn&apos;t load this month.</p>
      ) : closed ? (
        <div className="mt-4 grid gap-2 font-noto text-xs text-text sm:grid-cols-3">
          <p>Recognised revenue: <strong>{formatKobo(status.close!.recognisedKobo ?? 0)}</strong></p>
          <p>After VAT and fees: <strong>{formatKobo(status.close!.netKobo ?? status.close!.recognisedKobo ?? 0)}</strong></p>
          <p>Paid to creators (credits): <strong className="text-gold">{formatKobo(status.close!.creditsPaidKobo ?? status.close!.allocatedKobo ?? 0)}</strong> ({status.close!.creatorCount ?? 0} creators)</p>
          <p>Paid to animators: <strong className="text-gold">{formatKobo(status.close!.animationPaidKobo ?? 0)}</strong> ({status.close!.episodeWatches ?? 0} episode watches)</p>
          <p>Kept by the platform: <strong className="text-green2">{formatKobo(status.close!.platformKeptKobo ?? status.close!.unallocatedKobo ?? 0)}</strong></p>
          <p>Excluded (refunds): <strong>{formatKobo(status.close!.excludedRefundKobo ?? 0)}</strong></p>
          <p>Credits used: <strong>{status.close!.creditsUsed ?? status.close!.readCount ?? 0}</strong> by {status.close!.subscriberCount ?? 0} subscribers</p>
          <p className="text-muted">Closed {status.close!.closedAt ? new Date(status.close!.closedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : ""}</p>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
          <div className="font-noto text-xs text-text">
            <p>Recognised so far: <strong>{formatKobo(status.preview.recognisedKobo)}</strong> from {status.preview.subscriberCount} subscribers</p>
            <p>Credits used: <strong>{status.preview.creditsUsed ?? 0}</strong> · paid to creators so far: <strong>{formatKobo(status.preview.creditsPaidKobo ?? 0)}</strong></p>
            <p className="text-muted">{closable ? "Ready to close. Preparing a payout run also closes finished months." : `Can be closed from ${new Date(status.closableAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.`}</p>
          </div>
          <button type="button" onClick={close} disabled={!closable || closing} className="btn-primary flex items-center gap-1.5 text-xs disabled:opacity-40">
            {closing && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Close {periodLabel(period)}
          </button>
        </div>
      )}
    </section>
  );
}

/** One creator's ledger, bank status, and the "propose adjustment" form. */
function LedgerModal({ uid, onClose, onProposed }: { uid: string | null; onClose: () => void; onProposed: () => void }) {
  const { user } = useAuth();
  // Remounted per creator by the parent (key={uid}); ledger is also keyed defensively.
  const [loaded, setLoaded] = useState<{ uid: string; ledger: Ledger | null } | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (!uid || !user) return;
    let cancelled = false;
    getCreatorLedger(user, uid)
      .then((ledger) => { if (!cancelled) setLoaded({ uid, ledger }); })
      .catch(() => { if (!cancelled) setLoaded({ uid, ledger: null }); });
    return () => { cancelled = true; };
  }, [uid, user, reloads]);
  const ledger = loaded && loaded.uid === uid ? loaded.ledger : undefined;

  const amountKobo = Math.round((Number(amount) || 0) * 100);
  const validAmount = amountKobo !== 0 && Math.abs(amountKobo) <= MAX_ADJUSTMENT_KOBO;

  async function propose() {
    if (!user || !uid) return;
    setBusy(true);
    try {
      await proposeAdjustment(user, uid, amountKobo, reason);
      toast.success("Adjustment proposed — a Super Admin must approve it before it touches the balance.");
      setAmount("");
      setReason("");
      setReloads((n) => n + 1);
      onProposed();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't propose this adjustment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={!!uid} onClose={onClose} title={ledger ? `${ledger.creator.displayName} — ledger` : "Creator ledger"} widthClass="sm:max-w-3xl">
      {ledger === undefined ? <Skeleton className="h-48 w-full rounded-xl" /> : ledger === null ? (
        <p className="font-noto text-sm text-clay2">Couldn&apos;t load this ledger.</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-2 sm:grid-cols-4">
            {[
              ["Available", ledger.balance.availableKobo],
              ["Reserved for a run", ledger.balance.reservedKobo],
              ["Lifetime earned", ledger.balance.lifetimeEarnedKobo],
              ["Paid out", ledger.balance.lifetimePaidOutKobo],
            ].map(([label, kobo]) => (
              <div key={label as string} className="rounded-xl bg-bg3 p-3">
                <p className="font-noto text-[11px] text-muted">{label}</p>
                <p className="font-cinzel text-lg text-text">{formatKobo(kobo as number)}</p>
              </div>
            ))}
          </div>
          <p className="font-noto text-xs text-muted">
            Bank: {ledger.bank ? `${ledger.bank.bankName} ••${ledger.bank.accountLast4} (${ledger.bank.accountName})` : "none on file"}
            {ledger.bank?.hold && <span className="ml-2 text-red-400">{ledger.bank.hold}</span>}
          </p>

          <div className="max-h-72 overflow-y-auto rounded-xl border border-bg4">
            <table className="w-full border-collapse text-left">
              <tbody>
                {ledger.entries.length === 0 && <tr><td className="p-4 text-center font-noto text-xs text-muted">No ledger entries yet.</td></tr>}
                {ledger.entries.map((e) => (
                  <tr key={e.id} className="border-b border-bg4 last:border-0">
                    <td className="p-2 font-noto text-[11px] text-muted">{new Date(e.createdAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</td>
                    <td className="p-2 font-syne text-xs text-text">{ENTRY_LABEL[e.type] ?? e.type}<p className="font-noto text-[10px] text-muted">{e.description}</p></td>
                    <td className={`p-2 text-right font-syne text-xs font-bold ${e.amountKobo < 0 ? "text-red-400" : "text-green2"}`}>{e.amountKobo > 0 ? "+" : ""}{formatKobo(e.amountKobo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-bg4 bg-bg3 p-4">
            <p className="font-syne text-xs font-semibold text-text">Propose an adjustment</p>
            <p className="mt-1 font-noto text-[11px] text-muted">Positive adds to what they&apos;re owed, negative deducts. A different Super Admin must approve it; it is recorded forever.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₦ ±0.00" aria-label="Adjustment amount in naira" className="input-base w-32 text-sm" />
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (at least 10 characters)" aria-label="Adjustment reason" maxLength={600} className="input-base min-w-[220px] flex-1 text-sm" />
              <button type="button" onClick={propose} disabled={busy || !validAmount || reason.trim().length < 10} className="btn-primary flex items-center gap-1.5 text-sm disabled:opacity-40">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Propose
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Accountant → Creator Balances: what every creator is owed right now (from the server ledger),
 * drill-down into any creator's entries, adjustments, and the Platinum month close. */
export default function CreatorEarningsTab() {
  const { user } = useAuth();
  const [rows, setRows] = useState<BalanceRow[] | null>(null);
  const [adjustments, setAdjustments] = useState<LedgerAdjustment[]>([]);
  const [search, setSearch] = useState("");
  const [openUid, setOpenUid] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!user) return;
    getCreatorBalances(user).then((r) => setRows(r.balances)).catch(() => { setRows([]); toast.error("Couldn't load creator balances."); });
    getAdjustments(user).then((r) => setAdjustments(r.adjustments)).catch(() => setAdjustments([]));
  }, [user]);
  useEffect(load, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter((r) => !q || r.displayName.toLowerCase().includes(q) || (r.handle ?? "").toLowerCase().includes(q) || r.uid.includes(q));
  }, [rows, search]);
  const totals = useMemo(() => (rows ?? []).reduce((t, r) => ({ available: t.available + r.availableKobo, reserved: t.reserved + r.reservedKobo, payable: t.payable + (r.availableKobo >= MIN_PAYOUT_KOBO ? 1 : 0) }), { available: 0, reserved: 0, payable: 0 }), [rows]);

  return (
    <div className="flex flex-col gap-5">
      <PlatinumPoolCard />

      <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-syne text-sm font-semibold text-text">Creator balances</h3>
            <p className="font-noto text-xs text-muted">
              Owed now: <strong className="text-gold">{formatKobo(totals.available)}</strong> · reserved in a run: {formatKobo(totals.reserved)} · {totals.payable} at or above the {formatKobo(MIN_PAYOUT_KOBO)} minimum
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search creators" aria-label="Search creators" className="input-base w-48 pl-9 text-xs" />
            </div>
            <button type="button" onClick={load} className="btn-ghost p-2" aria-label="Refresh"><RefreshCw className="h-4 w-4" /></button>
          </div>
        </div>

        {rows === null ? <Skeleton className="mt-4 h-40 w-full rounded-xl" /> : filtered.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-muted2 p-6 text-center font-noto text-sm text-muted">No creator has earned anything yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-xl border border-bg4">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead>
                <tr className="border-b border-bg4 bg-bg3">
                  {["Creator", "Available", "Reserved", "Lifetime earned", "Paid out"].map((h) => (
                    <th key={h} className="p-2.5 font-syne text-[11px] font-semibold uppercase tracking-wide text-muted">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.uid} onClick={() => setOpenUid(r.uid)} className="cursor-pointer border-b border-bg4 last:border-0 hover:bg-bg3">
                    <td className="p-2.5">
                      <div className="flex items-center gap-2.5">
                        <Avatar uid={r.uid} photoURL={r.photoURL ?? undefined} displayName={r.displayName} size={28} />
                        <div className="min-w-0">
                          <p className="truncate font-syne text-xs font-semibold text-text">{r.displayName}</p>
                          {r.handle && <p className="truncate font-noto text-[11px] text-muted">@{r.handle}</p>}
                        </div>
                      </div>
                    </td>
                    <td className={`p-2.5 font-syne text-xs font-bold ${r.availableKobo >= MIN_PAYOUT_KOBO ? "text-gold" : "text-text"}`}>{formatKobo(r.availableKobo)}</td>
                    <td className="p-2.5 font-noto text-xs text-text">{formatKobo(r.reservedKobo)}</td>
                    <td className="p-2.5 font-noto text-xs text-text">{formatKobo(r.lifetimeEarnedKobo)}</td>
                    <td className="p-2.5 font-noto text-xs text-text">{formatKobo(r.lifetimePaidOutKobo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {adjustments.length > 0 && (
        <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <h3 className="mb-3 font-syne text-sm font-semibold text-text">Adjustments</h3>
          <ul className="flex flex-col gap-2">
            {adjustments.slice(0, 20).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-bg3 px-4 py-2.5 font-noto text-xs text-text">
                <span>{a.displayName ?? a.uid} — {a.reason}</span>
                <span className="flex items-center gap-3">
                  <strong className={a.amountKobo < 0 ? "text-red-400" : "text-green2"}>{a.amountKobo > 0 ? "+" : ""}{formatKobo(a.amountKobo)}</strong>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${a.status === "approved" ? "bg-green/20 text-green2" : a.status === "rejected" ? "bg-red-500/15 text-red-400" : "bg-gold/15 text-gold"}`}>{a.status}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <LedgerModal key={openUid ?? "none"} uid={openUid} onClose={() => setOpenUid(null)} onProposed={load} />
    </div>
  );
}

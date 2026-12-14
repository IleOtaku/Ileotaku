"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { CheckCircle2, ChevronDown, Loader2, Lock, Search, TriangleAlert } from "lucide-react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { Skeleton } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { db } from "@/lib/firebase";
import { entryBreakdown } from "@/lib/earningsBreakdown";
import { CREATOR_SPLITS, EARNINGS_HOLD_DAYS, formatKobo, formatNGN, periodLabel } from "@/lib/earningsConfig";
import { ENTRY_LABEL, callApi, getMyEarnings, getMyPayoutDetails, type MyEarnings } from "@/lib/payouts";
import type { CreatorLedgerEntry, EarningsRecord, PayoutDetails } from "@/types";
import { celebrateEarnings } from "@/lib/secrets";

interface Bank {
  name: string;
  code: string;
}

const LEGACY_STATUS_STYLE: Record<string, { label: string; className: string }> = {
  pending: { label: "Processing", className: "bg-gold/15 text-gold" },
  processing: { label: "Processing", className: "bg-gold/15 text-gold" },
  paid: { label: "Paid", className: "bg-green/20 text-green2" },
  failed: { label: "Failed", className: "bg-red-500/15 text-red-400" },
};

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
      <p className="font-noto text-xs text-muted">{label}</p>
      <p className="mt-2 font-cinzel text-xl text-text">{value}</p>
      {hint && <p className="mt-1 font-noto text-[11px] text-muted">{hint}</p>}
    </div>
  );
}

/** Searchable bank selector — a plain filtered list rather than a native <select>, since Nigeria has
 * 100+ banks and nobody can find theirs by scrolling. */
function BankSelect({ banks, value, onChange, disabled }: { banks: Bank[]; value: Bank | null; onChange: (b: Bank) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? banks.filter((b) => b.name.toLowerCase().includes(q)) : banks;
  }, [banks, filter]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="input-base flex w-full items-center justify-between text-left text-sm disabled:opacity-60"
      >
        <span className={value ? "text-text" : "text-muted"}>{value?.name ?? "Select your bank"}</span>
        <ChevronDown className="h-4 w-4 text-muted" />
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-bg4 bg-bg2 shadow-xl">
          <div className="relative border-b border-bg4 p-2">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              autoFocus
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search banks..."
              className="input-base w-full pl-8 text-sm"
            />
          </div>
          <ul className="max-h-56 overflow-y-auto py-1">
            {shown.length === 0 && <li className="px-4 py-3 font-noto text-xs text-muted">No bank matches “{filter}”.</li>}
            {shown.map((b) => (
              <li key={b.code}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(b);
                    setOpen(false);
                    setFilter("");
                  }}
                  className="w-full px-4 py-2 text-left font-noto text-sm text-text hover:bg-bg3"
                >
                  {b.name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Creator dashboard → Payout tab: live creator balance (from the server ledger — earnings post the
 * moment a reader unlocks, tips, or a Platinum month closes), this month by source, every ledger
 * entry, and the bank account payouts go to. Bank details are only ever written by the server
 * (app/api/paystack/create-recipient), which resolves the account name from Paystack itself. */
export default function PayoutTab() {
  const { user } = useAuth();
  const uid = user?.uid;

  const [legacyRows, setLegacyRows] = useState<EarningsRecord[]>([]);
  const [earnings, setEarnings] = useState<MyEarnings | null | undefined>(undefined);
  const [saved, setSaved] = useState<PayoutDetails | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);

  const [banks, setBanks] = useState<Bank[]>([]);
  const [banksError, setBanksError] = useState(false);
  const [bank, setBank] = useState<Bank | null>(null);
  const [accountNumber, setAccountNumber] = useState("");
  const [verifiedName, setVerifiedName] = useState<string | null>(null);
  const [verifiedKey, setVerifiedKey] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Payouts from the pre-ledger system, if any — shown read-only under "Earlier payouts".
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(
      query(collection(db, "earnings"), where("creatorId", "==", uid)),
      (snap) => setLegacyRows(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as EarningsRecord)),
      () => setLegacyRows([])
    );
  }, [uid]);

  // Server-computed from the caller's own ledger; refreshed every minute.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const load = () => getMyEarnings(user)
      .then((data) => { if (!cancelled) setEarnings(data); })
      .catch(() => { if (!cancelled) setEarnings((prev) => prev ?? null); });
    load();
    const timer = setInterval(load, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [user]);

  useEffect(() => {
    if (!uid) return;
    getMyPayoutDetails(uid)
      .then(setSaved)
      .catch(() => setSaved(null));
  }, [uid]);

  useEffect(() => {
    fetch("/api/paystack/banks")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((list: Bank[]) => setBanks(list))
      .catch(() => setBanksError(true));
  }, []);

  const currentKey = `${bank?.code ?? ""}:${accountNumber}`;
  const isVerified = !!verifiedName && verifiedKey === currentKey;

  async function handleVerify() {
    if (!user || !bank) return;
    setVerifying(true);
    setVerifyError(null);
    setVerifiedName(null);
    try {
      const res = await callApi<{ account_name: string }>(
        user,
        `/api/paystack/verify-account?account_number=${accountNumber}&bank_code=${bank.code}`
      );
      setVerifiedName(res.account_name);
      setVerifiedKey(currentKey);
    } catch (error) {
      setVerifyError(error instanceof Error ? error.message : "Couldn't verify this account.");
    } finally {
      setVerifying(false);
    }
  }

  async function handleSave() {
    if (!user || !bank || !isVerified) return;
    setSaving(true);
    try {
      await callApi(user, "/api/paystack/create-recipient", {
        method: "POST",
        body: { bankCode: bank.code, bankName: bank.name, accountNumber, accountName: verifiedName, creatorUid: user.uid },
      });
      toast.success(saved ? "Bank account changed. For your security, payouts pause for 72 hours." : "Bank account saved. You're set up for payouts!");
      setSaved(await getMyPayoutDetails(user.uid));
      setEditing(false);
      setBank(null);
      setAccountNumber("");
      setVerifiedName(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save your bank account.");
    } finally {
      setSaving(false);
    }
  }

  const sortedLegacy = useMemo(
    () => [...legacyRows].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    [legacyRows]
  );
  const balance = earnings?.balance;
  const lifetimeKobo = balance?.lifetimeEarnedKobo ?? 0;
  const earnerUid = user?.uid;
  // Hidden: the first naira (and each big milestone after it) gets a celebration, once.
  useEffect(() => {
    if (earnerUid && lifetimeKobo > 0) celebrateEarnings(earnerUid, lifetimeKobo);
  }, [earnerUid, lifetimeKobo]);
  const minimum = earnings?.minimumPayoutKobo ?? 100_000;
  const progress = balance ? Math.min(100, Math.round((balance.availableKobo / minimum) * 100)) : 0;

  const showForm = editing || saved === null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex items-center gap-2">
        <h2 className="font-cinzel text-xl text-text">Payout Settings 💰</h2>
        <Lock className="h-4 w-4 text-gold" aria-label="Secure" />
      </div>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {earnings === undefined ? (
          [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-24 w-full rounded-2xl" />)
        ) : earnings === null || !balance ? (
          <p className="col-span-full font-noto text-sm text-clay2">Couldn&apos;t load your earnings. Refresh to try again.</p>
        ) : (
          <>
            <StatCard label="Available balance" value={formatKobo(balance.availableKobo)} hint={balance.availableKobo >= minimum ? "Included in the next payout" : `Paid once it reaches ${formatKobo(minimum)}`} />
            <StatCard
              label="Pending"
              value={formatKobo(balance.pendingKobo ?? 0)}
              hint={
                (balance.pendingKobo ?? 0) > 0 && earnings.nextAvailableAt
                  ? `Next available ${new Date(earnings.nextAvailableAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
                  : `Earnings wait ${earnings.holdDays ?? EARNINGS_HOLD_DAYS} days for refunds`
              }
            />
            <StatCard label="In a payout right now" value={formatKobo(balance.reservedKobo)} hint={balance.reservedKobo > 0 ? "Reserved, awaiting transfer" : "Nothing in transit"} />
            <StatCard label="Lifetime earned" value={formatKobo(balance.lifetimeEarnedKobo)} />
            <StatCard label="Paid out" value={formatKobo(balance.lifetimePaidOutKobo)} />
          </>
        )}
      </section>

      {earnings && balance && (
        <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-syne text-sm font-semibold text-text">{periodLabel(earnings.period)} so far</h3>
            <span className="font-cinzel text-lg text-gold">{formatKobo(earnings.summary.totalKobo)}</span>
          </div>
          <div className="mt-3 grid gap-2 font-noto text-xs text-text sm:grid-cols-2 lg:grid-cols-4">
            <p>Chapter &amp; episode unlocks ({Math.round(CREATOR_SPLITS.coinUnlocks * 100)}%): <strong>{formatKobo(earnings.summary.chapterUnlockKobo)}</strong></p>
            <p>Tips ({Math.round(CREATOR_SPLITS.tips * 100)}%): <strong>{formatKobo(earnings.summary.tipKobo)}</strong></p>
            <p>Gifts ({Math.round(CREATOR_SPLITS.gifts * 100)}%): <strong>{formatKobo(earnings.summary.giftKobo ?? 0)}</strong></p>
            <p>Sticker sales ({Math.round(CREATOR_SPLITS.stickerSales * 100)}%): <strong>{formatKobo(earnings.summary.stickerKobo ?? 0)}</strong></p>
            <p>Flair packs ({Math.round(CREATOR_SPLITS.flairPackSales * 100)}%): <strong>{formatKobo(earnings.summary.packKobo ?? 0)}</strong></p>
            <p>Platinum: <strong>{formatKobo(earnings.summary.platinumKobo)}</strong></p>
          </div>
          <p className="mt-2 font-noto text-[11px] text-muted">
            {earnings.platinumCredits ?? 0} Platinum credit{earnings.platinumCredits === 1 ? "" : "s"} spent on your chapters this month. Platinum episode watches are added when the month closes.
            All earnings are shared after VAT and payment fees, and become payable {earnings.holdDays ?? EARNINGS_HOLD_DAYS} days after they&apos;re earned.
          </p>
          <div className="mt-4">
            <div className="mb-1 flex justify-between font-noto text-[11px] text-muted">
              <span>Towards the {formatKobo(minimum)} payout minimum</span><span>{progress}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-bg4"><div className="h-full rounded-full bg-gold" style={{ width: `${progress}%` }} /></div>
          </div>
          {earnings.payoutHold && (
            <p className="mt-3 flex items-start gap-2 rounded-xl bg-red-500/10 p-3 font-noto text-xs text-red-300">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> Payouts paused: {earnings.payoutHold}. Your earnings keep accruing and nothing is lost.
            </p>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <h3 className="mb-4 font-syne text-sm font-semibold text-text">Bank Account</h3>

        {saved === undefined ? (
          <Skeleton className="h-16 w-full rounded-xl" />
        ) : (
          <>
            {saved && !editing && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-bg3 p-4">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 font-syne text-sm font-semibold text-green2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" /> <span className="truncate">{saved.accountName}</span>
                  </p>
                  <p className="mt-0.5 font-noto text-xs text-muted">
                    {saved.bankName} · •••• {saved.accountNumber.slice(-4)}
                  </p>
                </div>
                <button type="button" onClick={() => setEditing(true)} className="btn-ghost text-xs">
                  Change account
                </button>
              </div>
            )}

            {showForm && (
              <div className="flex flex-col gap-4">
                {banksError ? (
                  <p className="font-noto text-sm text-clay2">Couldn&apos;t load the list of banks. Refresh and try again.</p>
                ) : banks.length === 0 ? (
                  <Skeleton className="h-11 w-full rounded-xl" />
                ) : (
                  <div>
                    <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Bank</label>
                    <BankSelect banks={banks} value={bank} onChange={(b) => { setBank(b); setVerifiedName(null); }} disabled={saving} />
                  </div>
                )}

                <div>
                  <label htmlFor="acct-number" className="mb-1.5 block font-syne text-xs font-semibold text-muted">
                    Account number
                  </label>
                  <input
                    id="acct-number"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={10}
                    value={accountNumber}
                    onChange={(e) => {
                      setAccountNumber(e.target.value.replace(/\D/g, "").slice(0, 10));
                      setVerifiedName(null);
                      setVerifyError(null);
                    }}
                    placeholder="10-digit NUBAN"
                    className="input-base w-full text-sm tabular-nums"
                  />
                </div>

                {isVerified && (
                  <p className="flex items-center gap-1.5 font-syne text-sm font-semibold uppercase text-green2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" /> {verifiedName}
                  </p>
                )}
                {verifyError && <p className="font-noto text-xs text-clay2">{verifyError}</p>}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleVerify}
                    disabled={verifying || !bank || accountNumber.length !== 10}
                    className="btn-ghost flex items-center gap-1.5 text-sm disabled:opacity-40"
                  >
                    {verifying ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Verify Account
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving || !isVerified}
                    className="btn-primary flex items-center gap-1.5 text-sm disabled:opacity-40"
                  >
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
                  </button>
                  {saved && (
                    <button type="button" onClick={() => setEditing(false)} className="btn-ghost text-sm">
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        <p className="mt-4 flex items-center gap-1.5 font-noto text-[11px] text-muted">
          <Lock className="h-3 w-3 shrink-0" /> Your bank details are secured and only used for payouts.
        </p>
      </section>

      <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <h3 className="mb-4 font-syne text-sm font-semibold text-text">Activity</h3>
        {earnings === undefined ? (
          <Skeleton className="h-16 w-full rounded-xl" />
        ) : !earnings || earnings.recentEntries.length === 0 ? (
          <p className="font-noto text-sm text-muted">No earnings yet — they appear here the moment a reader unlocks a paid chapter, tips you, or a Platinum month closes.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {earnings.recentEntries.map((e) => (
              <li key={e.id} className="rounded-xl bg-bg3 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-syne text-sm font-semibold text-text">{ENTRY_LABEL[e.type] ?? e.type}</p>
                    <p className="font-noto text-xs text-muted">
                      {e.description} · {shortDate(e.createdAt)}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className={`font-syne text-sm font-bold ${e.amountKobo < 0 ? "text-muted" : "text-green2"}`}>{e.amountKobo > 0 ? "+" : ""}{formatKobo(e.amountKobo)}</span>
                    {e.pending === true && e.maturesAt ? (
                      <p className="font-noto text-[10px] text-gold2">Held until {shortDate(e.maturesAt)}</p>
                    ) : e.pending === false ? (
                      <p className="font-noto text-[10px] text-muted">Payable</p>
                    ) : null}
                  </div>
                </div>
                <EntryBreakdownDetails entry={e} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {sortedLegacy.length > 0 && (
        <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <h3 className="mb-4 font-syne text-sm font-semibold text-text">Earlier payouts</h3>
          <ul className="flex flex-col gap-2">
            {sortedLegacy.map((r) => {
              const badge = LEGACY_STATUS_STYLE[r.payoutStatus] ?? LEGACY_STATUS_STYLE.pending;
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-bg3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-syne text-sm font-semibold text-text">{formatNGN(r.amount)}</p>
                    <p className="font-noto text-xs text-muted">{periodLabel(r.period)}</p>
                    {r.payoutStatus === "failed" && r.failureReason && <p className="mt-0.5 font-noto text-[11px] text-red-400">{r.failureReason}</p>}
                  </div>
                  <span className={`rounded-full px-2.5 py-1 font-syne text-[11px] font-semibold ${badge.className}`}>{badge.label}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** "How was this worked out?" for one earning: what was paid, what VAT and card fees took, the
 * share, and what the platform kept (lib/earningsBreakdown.ts). Older entries didn't record it. */
function EntryBreakdownDetails({ entry }: { entry: CreatorLedgerEntry }) {
  const b = entryBreakdown(entry);
  if (!b) return null;
  const row = (label: string, value: string, strong = false) => (
    <div className="flex justify-between gap-3">
      <span>{label}</span>
      <span className={strong ? "font-semibold text-text" : undefined}>{value}</span>
    </div>
  );
  return (
    <details className="mt-2 font-noto text-[11px] text-muted">
      <summary className="cursor-pointer select-none text-gold2 hover:underline">How was this worked out?</summary>
      <div className="mt-2 flex flex-col gap-1 rounded-lg bg-bg2 p-3">
        {b.kind === "coins" ? (
          <>
            {row("The buyer paid (for the coins used)", formatKobo(b.paidKobo))}
            {row("VAT and card fees (paid to government and Paystack)", `− ${formatKobo(b.costsKobo)}`)}
            {row("Left to share", formatKobo(b.netKobo))}
            {row(`Your share (${b.sharePercent}%)`, formatKobo(b.creatorKobo), true)}
            {row("ÍléOtaku keeps", formatKobo(b.platformKobo))}
          </>
        ) : (
          <>
            {row("Platinum credits spent", String(b.credits))}
            {row(`Per credit (${b.sharePercent}% of the member's fee after VAT and card fees, ÷ ${b.allowance})`, formatKobo(b.perCreditKobo))}
            {row("You earned", formatKobo(b.creatorKobo), true)}
          </>
        )}
      </div>
    </details>
  );
}

"use client";

import { useEffect, useState } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import { Skeleton } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { EARNINGS_HOLD_DAYS, formatKobo, periodLabel } from "@/lib/earningsConfig";
import { callApi } from "@/lib/payouts";

interface Cash { coinsKobo: number; platinumKobo: number; otherKobo: number; totalKobo: number; count: number }
interface FinanceOverview {
  periods: { thisMonth: string; lastMonth: string };
  cash: { thisMonth: Cash; lastMonth: Cash };
  refunds: { thisMonthKobo: number; lastMonthKobo: number };
  accruedThisMonth: { chapterUnlockKobo: number; tipKobo: number; giftKobo?: number; stickerKobo: number; packKobo?: number; platinumKobo: number; adjustmentKobo: number; paidOutKobo: number; returnedKobo: number; creatorEarnedKobo: number };
  recognisedThisMonth: { coinSpendKobo: number; platinumKobo: number; otherKobo: number; totalKobo: number };
  platformMarginThisMonthKobo: number;
  owed: { availableKobo: number; reservedKobo: number; pendingKobo?: number; creatorsOwed: number; creatorsPayable: number; belowMinimumKobo: number };
  coinLiability: { kobo: number; coins: number; wallets: number };
  openRuns: { id: string; status: string; totalKobo: number; creatorCount: number }[];
  platinum: { lastMonthClose: null | { status: string; allocatedKobo?: number; unallocatedKobo?: number }; thisMonthRecognisedKobo: number };
  payoutsEnabled: boolean;
  minimumPayoutKobo: number;
}

function Stat({ label, value, sub, subClass }: { label: string; value: string; sub?: string; subClass?: string }) {
  return (
    <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
      <p className="font-noto text-xs text-muted">{label}</p>
      <p className="mt-2 font-cinzel text-2xl text-text">{value}</p>
      {sub && <p className={`mt-1 font-noto text-xs ${subClass ?? "text-muted"}`}>{sub}</p>}
    </div>
  );
}

function Bar({ label, kobo, max, color, note }: { label: string; kobo: number; max: number; color: string; note?: string }) {
  const pct = max > 0 ? Math.max(kobo > 0 ? 2 : 0, (kobo / max) * 100) : 0;
  return (
    <div>
      <div className="mb-1 flex items-center justify-between font-noto text-xs text-muted">
        <span>{label}{note && <span className="ml-1.5 text-[10px] text-muted2">{note}</span>}</span>
        <span>{formatKobo(kobo)}</span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-bg3">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Accountant → Overview. Every figure comes from /api/admin/finance-overview (server, integer
 * kobo): verified Paystack cash, refunds, creator earnings accrued at the moment they happened,
 * what is owed right now, and the Platinum pool. */
export default function AccountantOverviewTab() {
  const { user } = useAuth();
  const [data, setData] = useState<FinanceOverview | null | undefined>(undefined);

  useEffect(() => {
    if (!user) return;
    callApi<FinanceOverview>(user, "/api/admin/finance-overview").then(setData).catch(() => setData(null));
  }, [user]);

  if (data === null) return <p className="font-noto text-sm text-clay2">Couldn&apos;t load the finance overview. Refresh to try again.</p>;
  if (data === undefined) {
    return (
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-28 w-full rounded-2xl" />)}
      </div>
    );
  }

  const { cash, refunds, accruedThisMonth: a, owed, platinum, periods } = data;
  const last = cash.lastMonth.totalKobo;
  const change = last === 0 ? (cash.thisMonth.totalKobo > 0 ? 100 : 0) : Math.round(((cash.thisMonth.totalKobo - last) / last) * 100);
  const up = change >= 0;
  const max = Math.max(cash.thisMonth.coinsKobo, cash.thisMonth.platinumKobo, cash.thisMonth.otherKobo, a.chapterUnlockKobo, a.tipKobo, a.giftKobo ?? 0, a.platinumKobo, 1);

  return (
    <div className="flex flex-col gap-6">
      {!data.payoutsEnabled && (
        <p className="rounded-xl border border-gold/40 bg-gold/10 p-3 font-noto text-xs text-gold">
          Payout sending is switched off. A Super Admin can switch it on from the Payout runs tab. Creator earnings still accrue in the ledger and nothing is lost.
        </p>
      )}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative">
          {up ? <TrendingUp className="absolute right-4 top-4 h-5 w-5 text-green2" /> : <TrendingDown className="absolute right-4 top-4 h-5 w-5 text-clay2" />}
          <Stat label={`Cash in — ${periodLabel(periods.thisMonth)}`} value={formatKobo(cash.thisMonth.totalKobo)}
          sub={`${up ? "+" : ""}${change}% vs ${periodLabel(periods.lastMonth)} (${formatKobo(last)})`} subClass={up ? "text-green2" : "text-clay2"} />
        </div>
        <Stat label="Refunds processed" value={formatKobo(refunds.thisMonthKobo)} sub={`${formatKobo(refunds.lastMonthKobo)} last month`} />
        <Stat label="Creator earnings accrued" value={formatKobo(a.creatorEarnedKobo)} sub="this month, posted as it happened" />
        <Stat label="Revenue earned this month" value={formatKobo(data.recognisedThisMonth.totalKobo)}
          sub={`coins spent ${formatKobo(data.recognisedThisMonth.coinSpendKobo)} · Platinum ${formatKobo(data.recognisedThisMonth.platinumKobo)} · other ${formatKobo(data.recognisedThisMonth.otherKobo)}`} />
        <Stat label="Platform margin" value={formatKobo(data.platformMarginThisMonthKobo)}
          sub="earned − refunds − creator earnings, before Paystack fees and tax" subClass={data.platformMarginThisMonthKobo < 0 ? "text-clay2" : undefined} />
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Owed to creators now" value={formatKobo(owed.availableKobo)} sub={`${owed.creatorsOwed} creators · ${formatKobo(owed.reservedKobo)} reserved in a run`} />
        <Stat label={`Pending (${EARNINGS_HOLD_DAYS}-day hold)`} value={formatKobo(owed.pendingKobo ?? 0)} sub="earned, not payable until the hold ends" />
        <Stat label="Unspent coins (owed to buyers)" value={formatKobo(data.coinLiability.kobo)}
          sub={`${Math.round(data.coinLiability.coins).toLocaleString()} coins in ${data.coinLiability.wallets} wallets — not income until spent`} />
        <Stat label="Payable at next run" value={String(owed.creatorsPayable)} sub={`at or above ${formatKobo(data.minimumPayoutKobo)}`} subClass="text-green2" />
        <Stat label="Rolling over" value={formatKobo(owed.belowMinimumKobo)} sub="below the minimum — still owed" />
        <Stat label="Open payout runs" value={String(data.openRuns.length)}
          sub={data.openRuns.length ? data.openRuns.map((r) => `${r.creatorCount} creators · ${formatKobo(r.totalKobo)}`).join("; ") : "Nothing awaiting approval or in transfer"} />
      </section>

      <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <h3 className="mb-4 font-syne text-sm font-semibold text-text">This month</h3>
        <div className="flex flex-col gap-4">
          <Bar label="Coin pack sales" kobo={cash.thisMonth.coinsKobo} max={max} color="bg-clay" note="cash" />
          <Bar label="Platinum" kobo={cash.thisMonth.platinumKobo} max={max} color="bg-gold" note="cash, recognised over the months it covers" />
          <Bar label="Other purchases" kobo={cash.thisMonth.otherKobo} max={max} color="bg-muted2" note="cash, e.g. verification" />
          <Bar label="Creator share — chapter & episode unlocks" kobo={a.chapterUnlockKobo} max={max} color="bg-green2" />
          <Bar label="Creator share — tips" kobo={a.tipKobo} max={max} color="bg-green2" />
          <Bar label="Creator share — gifts" kobo={a.giftKobo ?? 0} max={max} color="bg-gold2" />
          <Bar label="Creator share — sticker sales" kobo={a.stickerKobo} max={max} color="bg-green2" />
          <Bar label="Creator share — flair packs" kobo={a.packKobo ?? 0} max={max} color="bg-gold2" />
          <Bar label="Creator share — Platinum" kobo={a.platinumKobo} max={max} color="bg-plat" note="posted when a month closes" />
        </div>
        <p className="mt-4 font-noto text-[11px] text-muted">
          Platinum recognised for {periodLabel(periods.thisMonth)}: {formatKobo(platinum.thisMonthRecognisedKobo)}.
          {platinum.lastMonthClose?.status === "closed"
            ? ` ${periodLabel(periods.lastMonth)} closed: ${formatKobo(platinum.lastMonthClose.allocatedKobo ?? 0)} to creators, ${formatKobo(platinum.lastMonthClose.unallocatedKobo ?? 0)} unallocated.`
            : ` ${periodLabel(periods.lastMonth)} is not closed yet (Creator Balances → Platinum pool).`}
          {" "}Paid out this month: {formatKobo(a.paidOutKobo)}; returned after failed transfers: {formatKobo(a.returnedKobo)}.
        </p>
      </section>
    </div>
  );
}

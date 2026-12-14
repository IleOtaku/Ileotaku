"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { ArrowLeft, Download } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { campaignAction, fundCampaignWithCard, getCampaignReport, type CampaignReport } from "@/lib/adsClient";
import {
  AD_MIN_BUDGET_KOBO, AD_PLACEMENTS, AD_STATUS_LABEL, adCheckout, ctr, nairaLabel, remainingKobo, topUpProblem, unitCostKobo,
  type AdDailyStats,
} from "@/lib/adsConfig";
import { Button, Spinner, Tabs } from "@/components/ui";
import { loginHref } from "@/lib/authRedirect";
import DailyChart from "./DailyChart";
import CampaignEditor from "./CampaignEditor";
import AdCreativeView from "@/components/ads/AdCreativeView";

type Row = { impressions: number; clicks: number; spendKobo: number };
function sumBy(daily: AdDailyStats[], key: "byPlacement" | "byCreative"): Record<string, Row> {
  const out: Record<string, Row> = {};
  for (const d of daily) {
    for (const [k, v] of Object.entries(d[key] ?? {})) {
      const r = (out[k] ??= { impressions: 0, clicks: 0, spendKobo: 0 });
      r.impressions += v?.impressions ?? 0; r.clicks += v?.clicks ?? 0; r.spendKobo += v?.spendKobo ?? 0;
    }
  }
  return out;
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-bg4 bg-bg2 p-4">
      <p className="font-noto text-xs text-muted">{label}</p>
      <p className="mt-1 font-syne text-2xl font-semibold text-text tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 font-noto text-[11px] text-muted">{hint}</p>}
    </div>
  );
}

function BreakdownTable({ title, rows, label }: { title: string; rows: Record<string, Row>; label: (k: string) => string }) {
  const entries = Object.entries(rows);
  return (
    <section className="rounded-2xl border border-bg4 bg-bg2 p-4">
      <h3 className="mb-2 font-syne text-sm font-semibold text-text">{title}</h3>
      {entries.length === 0 ? <p className="font-noto text-xs text-muted">No delivery yet.</p> : (
        <table className="w-full text-left font-noto text-xs">
          <thead className="text-muted"><tr><th className="py-1">Name</th><th className="text-right">Impr.</th><th className="text-right">Clicks</th><th className="text-right">CTR</th><th className="text-right">Spend</th></tr></thead>
          <tbody>
            {entries.sort((a, b) => b[1].impressions - a[1].impressions).map(([k, r]) => (
              <tr key={k} className="border-t border-bg4 text-text">
                <td className="py-1.5">{label(k)}</td>
                <td className="text-right tabular-nums">{r.impressions.toLocaleString()}</td>
                <td className="text-right tabular-nums">{r.clicks.toLocaleString()}</td>
                <td className="text-right tabular-nums">{(ctr(r.impressions, r.clicks) * 100).toFixed(2)}%</td>
                <td className="text-right tabular-nums">{nairaLabel(r.spendKobo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function toCsv(daily: AdDailyStats[]): string {
  const rows = [["date", "impressions", "clicks", "ctr", "spend_naira"]];
  for (const d of daily) rows.push([d.date, String(d.impressions), String(d.clicks), (ctr(d.impressions, d.clicks) * 100).toFixed(2) + "%", (d.spendKobo / 100).toFixed(2)]);
  return rows.map((r) => r.join(",")).join("\n");
}

/** /advertise/[id]: results, budget and settings for one campaign. */
export default function CampaignDashboard({ id }: { id: string }) {
  const { user, loading } = useAuth();
  const [report, setReport] = useState<(CampaignReport & { loadedAt: number }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("results");
  const [topUp, setTopUp] = useState(String(AD_MIN_BUDGET_KOBO / 100));
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    getCampaignReport(id).then((r) => setReport({ ...r, loadedAt: Date.now() })).catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(() => { if (user) load(); }, [user, load]);

  const placements = useMemo(() => sumBy(report?.daily ?? [], "byPlacement"), [report]);
  const byCreative = useMemo(() => sumBy(report?.daily ?? [], "byCreative"), [report]);

  if (!loading && !user) return <p className="p-10 text-center font-noto text-sm text-muted">Please <Link href={loginHref(`/advertise/${id}`)} className="text-clay2 underline">sign in</Link> to see this campaign.</p>;
  if (error) return <p className="p-10 text-center font-noto text-sm text-clay2">{error}</p>;
  if (!report) return <div className="flex justify-center p-16"><Spinner /></div>;

  const c = report.campaign;
  const left = remainingKobo(c);
  const topUpKobo = Math.round(Number(topUp) * 100) || 0;
  const checkout = adCheckout(topUpKobo);
  const problem = topUpProblem(topUpKobo);

  async function act(action: "submit" | "pause" | "resume" | "end") {
    if (action === "end" && !window.confirm("End this campaign? It stops for good. You can ask us to refund unspent budget.")) return;
    setBusy(action);
    try {
      await campaignAction(id, action);
      toast.success(action === "submit" ? "Submitted for review." : action === "end" ? "Campaign ended." : action === "pause" ? "Paused." : "Running again.");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong.");
    } finally { setBusy(null); }
  }

  async function fund() {
    if (problem) return toast.error(problem);
    setBusy("fund");
    const result = await fundCampaignWithCard(id, topUpKobo);
    setBusy(null);
    if (result.success) { toast.success(`${nairaLabel(topUpKobo)} added to the budget.`); load(); }
    else toast.error(result.message ?? "Payment failed.");
  }

  function exportCsv() {
    const blob = new Blob([toCsv(report!.daily)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${c.name.replace(/[^\w-]+/g, "_")}-daily.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const statusTone = report.delivery === null ? "text-green2" : c.status === "rejected" ? "text-clay2" : "text-gold";

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8">
      <Link href="/advertise" className="mb-4 inline-flex items-center gap-1 font-noto text-sm text-muted hover:text-text"><ArrowLeft className="h-4 w-4" /> All campaigns</Link>
      <div className="mb-5 flex flex-wrap items-start gap-3">
        <div className="mr-auto min-w-0">
          <h1 className="truncate font-cinzel text-2xl text-ivory">{c.name}</h1>
          <p className="font-noto text-sm">
            <span className="text-muted">{AD_STATUS_LABEL[c.status]} · </span>
            <span className={statusTone} data-testid="delivery-status">{report.delivery ?? "Delivering"}</span>
            <span className="text-muted"> · {c.objective === "awareness" ? `Awareness, ${nairaLabel(c.rateKobo)} CPM` : `Traffic, ${nairaLabel(c.rateKobo)} per click`}</span>
          </p>
          {c.reviewNote && <p className="mt-2 rounded-lg border border-clay/30 bg-clay/10 px-3 py-2 font-noto text-xs text-clay2" data-testid="review-note">Note from our team: {c.reviewNote}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {(c.status === "draft" || c.status === "rejected") && <Button onClick={() => act("submit")} loading={busy === "submit"} data-testid="submit-campaign">Submit for review</Button>}
          {c.status === "active" && <Button variant="ghost" onClick={() => act("pause")} loading={busy === "pause"}>Pause</Button>}
          {c.status === "paused" && <Button onClick={() => act("resume")} loading={busy === "resume"}>Resume</Button>}
          {c.status !== "ended" && <Button variant="ghost" onClick={() => act("end")} loading={busy === "end"}>End</Button>}
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
        <Tile label="Impressions" value={c.impressions.toLocaleString()} hint="viewable, 1s+" />
        <Tile label="Clicks" value={c.clicks.toLocaleString()} />
        <Tile label="Click rate (CTR)" value={`${(ctr(c.impressions, c.clicks) * 100).toFixed(2)}%`} />
        <Tile label="Spent" value={nairaLabel(c.spentKobo)} hint={c.dailyCapKobo ? `limit ${nairaLabel(c.dailyCapKobo)}/day` : undefined} />
        <Tile label="Budget left" value={nairaLabel(left)} hint={`of ${nairaLabel(c.budgetKobo)} paid in`} />
        <Tile label={c.pricingModel === "cpm" ? "Cost per click" : "Cost per 1,000 views"}
          value={c.pricingModel === "cpm" ? (c.clicks ? nairaLabel(Math.round(c.spentKobo / c.clicks)) : "–") : (c.impressions ? nairaLabel(Math.round((c.spentKobo / c.impressions) * 1000)) : "–")}
          hint="effective" />
      </div>

      <Tabs className="mb-4" value={tab} onChange={setTab}
        tabs={[{ label: "Results", value: "results" }, { label: "Budget", value: "budget" }, { label: "Ads & settings", value: "settings" }]} />

      {tab === "results" && (
        <div className="flex flex-col gap-4">
          <DailyChart daily={report.daily} now={report.loadedAt} />
          <div className="grid gap-4 md:grid-cols-2">
            <BreakdownTable title="By placement (30 days)" rows={placements} label={(k) => AD_PLACEMENTS.find((p) => p.id === k)?.label ?? k} />
            <BreakdownTable title="By ad (30 days)" rows={byCreative} label={(k) => `Ad ${k.toUpperCase()}: ${c.creatives.find((x) => x.id === k)?.headline ?? "removed"}`} />
          </div>
          <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 self-start font-noto text-xs text-muted hover:text-text"><Download className="h-3.5 w-3.5" /> Download daily CSV</button>
        </div>
      )}

      {tab === "budget" && (
        <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
          <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
            <h3 className="mb-3 font-syne text-sm font-semibold text-text">Add budget</h3>
            {c.status === "ended" ? <p className="font-noto text-sm text-muted">This campaign has ended.</p> : (
              <>
                <label htmlFor="topup" className="font-syne text-xs font-semibold text-muted">Amount (₦)</label>
                <input id="topup" inputMode="numeric" className="input-base mt-1.5 w-full" value={topUp} onChange={(e) => setTopUp(e.target.value.replace(/[^\d]/g, ""))} data-testid="topup-input" />
                <div className="mt-3 space-y-1 font-noto text-xs text-muted">
                  <p className="flex justify-between"><span>Ad budget</span><span>{nairaLabel(checkout.budgetKobo)}</span></p>
                  <p className="flex justify-between"><span>VAT (7.5%)</span><span>{nairaLabel(checkout.vatKobo)}</span></p>
                  <p className="flex justify-between font-semibold text-text"><span>Charged to your card</span><span data-testid="topup-total">{nairaLabel(checkout.totalKobo)}</span></p>
                </div>
                {problem && topUp && <p className="mt-2 font-noto text-xs text-clay2">{problem}</p>}
                <Button className="mt-4 w-full" onClick={fund} loading={busy === "fund"} disabled={Boolean(problem)} data-testid="fund-campaign">Pay with Paystack</Button>
                <p className="mt-2 font-noto text-[11px] text-muted">
                  {c.status === "draft" ? "You can add budget now and submit after, or the other way round. Nothing runs until our team approves the ads." : "Budget is used as your ads are delivered."}
                  {" "}Paying by bank transfer instead? Contact us and we&apos;ll add it for you.
                </p>
              </>
            )}
          </section>
          <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
            <h3 className="mb-3 font-syne text-sm font-semibold text-text">Payments</h3>
            {report.funding.length === 0 ? <p className="font-noto text-xs text-muted">No payments yet.</p> : (
              <ul className="divide-y divide-bg4 font-noto text-xs">
                {report.funding.map((f) => (
                  <li key={f.id} className="flex justify-between gap-3 py-2 text-text">
                    <span>{new Date(f.at).toLocaleDateString()} · {f.method === "paystack" ? "Card" : "Bank transfer"}<span className="block text-[10px] text-muted">{f.reference}</span></span>
                    <span className="tabular-nums">{nairaLabel(f.amountKobo)}{f.vatKobo ? <span className="block text-right text-[10px] text-muted">+ {nairaLabel(f.vatKobo)} VAT</span> : null}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 font-noto text-[11px] text-muted">
              Spent {nairaLabel(c.spentKobo)} · Refunded {nairaLabel(c.refundedKobo)} · Left {nairaLabel(left)}.
              Each {c.pricingModel === "cpm" ? "viewable impression" : "click"} costs {nairaLabel(unitCostKobo(c))}.
            </p>
          </section>
        </div>
      )}

      {tab === "settings" && (
        c.status === "ended" ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {c.creatives.map((cr) => <AdCreativeView key={cr.id} creative={cr} variant="card" />)}
          </div>
        ) : (
          <CampaignEditor initial={c} onSaved={() => load()} />
        )
      )}
    </div>
  );
}

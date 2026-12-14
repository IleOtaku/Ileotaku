"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { adminAdSummary, adminCampaignAction, adminListCampaigns, type AdMoneySummary } from "@/lib/adsClient";
import { AD_PLACEMENTS, AD_STATUS_LABEL, ctr, nairaLabel, remainingKobo, type AdCampaign } from "@/lib/adsConfig";
import AdCreativeView from "@/components/ads/AdCreativeView";
import { Button, Spinner, Tabs } from "@/components/ui";

/**
 * ÍléOtaku Ads review queue and campaign controls. Approve/reject/pause: any admin.
 * Recording a bank-transfer payment and refunding unspent budget: Super Admin (the server checks).
 * Refunds are recorded here and the money itself is returned by hand (Paystack dashboard or bank).
 */
export default function AdminAdsTab({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const [view, setView] = useState<"review" | "all">("review");
  const [campaigns, setCampaigns] = useState<AdCampaign[] | null>(null);
  const [summary, setSummary] = useState<AdMoneySummary | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [credit, setCredit] = useState<Record<string, { amount: string; reference: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    adminListCampaigns(view).then(setCampaigns).catch((e: Error) => { toast.error(e.message); setCampaigns([]); });
    adminAdSummary().then(setSummary).catch(() => setSummary(null));
  }, [view]);
  useEffect(() => { load(); }, [load]);

  async function act(c: AdCampaign, action: "approve" | "reject" | "pause" | "credit" | "refund") {
    const note = (notes[c.id] ?? "").trim();
    if (action === "refund" && !window.confirm(`End "${c.name}" and record ${nairaLabel(remainingKobo(c))} as refunded? Send the money back by hand.`)) return;
    const extra: { note?: string; amountKobo?: number; reference?: string } = { note };
    if (action === "credit") {
      const f = credit[c.id] ?? { amount: "", reference: "" };
      extra.amountKobo = Math.round(Number(f.amount) * 100);
      extra.reference = f.reference.trim();
    }
    setBusy(c.id + action);
    try {
      await adminCampaignAction(c.id, action, extra);
      toast.success("Done.");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed.");
    } finally { setBusy(null); }
  }

  return (
    <div className="flex flex-col gap-5">
      {summary && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ["Ad budget paid in", nairaLabel(summary.fundedKobo)],
            ["Earned (delivered)", nairaLabel(summary.spentKobo)],
            ["Unspent (owed to advertisers)", nairaLabel(summary.unspentKobo)],
            ["Campaigns live / total", `${summary.live} / ${summary.campaigns}`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-2xl border border-bg4 bg-bg2 p-4">
              <p className="font-noto text-xs text-muted">{k}</p>
              <p className="mt-1 font-syne text-xl font-semibold text-text">{v}</p>
            </div>
          ))}
        </div>
      )}

      <Tabs value={view} onChange={(v) => { setCampaigns(null); setView(v as "review" | "all"); }} tabs={[{ label: "Waiting for review", value: "review" }, { label: "All campaigns", value: "all" }]} />

      {!campaigns ? <div className="flex justify-center p-10"><Spinner /></div>
        : campaigns.length === 0 ? <p className="rounded-2xl border border-dashed border-muted2 p-8 text-center font-noto text-sm text-muted">{view === "review" ? "Nothing waiting for review." : "No campaigns yet."}</p>
        : campaigns.map((c) => (
          <article key={c.id} className="rounded-2xl border border-bg4 bg-bg2 p-4" data-testid="admin-ad-campaign">
            <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="font-syne text-base font-semibold text-text">{c.name}</h3>
              <span className="font-noto text-xs text-muted">{AD_STATUS_LABEL[c.status]} · by {c.ownerName || c.ownerUid} · {c.objective} · {c.placements.map((p) => AD_PLACEMENTS.find((x) => x.id === p)?.label).join(", ")}{c.genres.length ? ` · ${c.genres.join(", ")}` : ""}</span>
            </div>
            <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {c.creatives.map((cr) => (
                <div key={cr.id}>
                  <AdCreativeView creative={cr} variant="card" testId="admin-ad-preview" />
                  <p className="mt-1 break-all font-noto text-[11px] text-muted">→ {cr.destinationUrl}</p>
                </div>
              ))}
            </div>
            <p className="mb-3 font-noto text-xs text-muted">
              Paid in {nairaLabel(c.budgetKobo)} · spent {nairaLabel(c.spentKobo)} · left {nairaLabel(remainingKobo(c))} · {c.impressions.toLocaleString()} impressions · {c.clicks.toLocaleString()} clicks ({(ctr(c.impressions, c.clicks) * 100).toFixed(2)}%)
            </p>
            {c.status !== "ended" && (
              <div className="flex flex-col gap-2">
                <input className="input-base w-full" placeholder="Note to the advertiser (required to reject)" value={notes[c.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))} />
                <div className="flex flex-wrap gap-2">
                  {c.status === "in_review" && <>
                    <Button onClick={() => act(c, "approve")} loading={busy === c.id + "approve"} data-testid="approve-ad">Approve</Button>
                    <Button variant="ghost" onClick={() => act(c, "reject")} loading={busy === c.id + "reject"}>Ask for changes</Button>
                  </>}
                  {c.status === "active" && <Button variant="ghost" onClick={() => act(c, "pause")} loading={busy === c.id + "pause"}>Pause</Button>}
                  {isSuperAdmin && <Button variant="danger" onClick={() => act(c, "refund")} loading={busy === c.id + "refund"}>End &amp; refund unspent</Button>}
                </div>
                {isSuperAdmin && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-bg4 pt-2">
                    <span className="font-noto text-xs text-muted">Bank transfer received:</span>
                    <input className="input-base w-28" inputMode="numeric" placeholder="₦ amount" value={credit[c.id]?.amount ?? ""}
                      onChange={(e) => setCredit((m) => ({ ...m, [c.id]: { amount: e.target.value.replace(/[^\d]/g, ""), reference: m[c.id]?.reference ?? "" } }))} />
                    <input className="input-base w-40" placeholder="Bank reference" value={credit[c.id]?.reference ?? ""}
                      onChange={(e) => setCredit((m) => ({ ...m, [c.id]: { amount: m[c.id]?.amount ?? "", reference: e.target.value } }))} />
                    <Button variant="ghost" onClick={() => act(c, "credit")} loading={busy === c.id + "credit"}>Add budget</Button>
                  </div>
                )}
              </div>
            )}
          </article>
        ))}
    </div>
  );
}

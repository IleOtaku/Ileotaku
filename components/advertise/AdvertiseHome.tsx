"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BarChart3, Eye, Megaphone, MousePointerClick, ShieldCheck, Wallet } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { listMyCampaigns } from "@/lib/adsClient";
import {
  AD_MIN_BUDGET_KOBO, AD_MIN_DAILY_CAP_KOBO, AD_PLACEMENTS, AD_RATES, AD_STATUS_LABEL, AD_VAT_BPS, ctr, nairaLabel, remainingKobo,
  type AdCampaign,
} from "@/lib/adsConfig";
import { Spinner } from "@/components/ui";
import { loginHref } from "@/lib/authRedirect";

function StatusPill({ status }: { status: AdCampaign["status"] }) {
  const tone = status === "active" ? "bg-green2/15 text-green2" : status === "rejected" ? "bg-clay/20 text-clay2" : status === "in_review" ? "bg-gold/15 text-gold" : "bg-white/10 text-muted";
  return <span className={`rounded-full px-2 py-0.5 font-noto text-[11px] font-semibold ${tone}`}>{AD_STATUS_LABEL[status]}</span>;
}

export function RateCard() {
  return (
    <section className="grid gap-3 sm:grid-cols-2" aria-label="Prices">
      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <div className="mb-2 flex items-center gap-2 text-gold"><Eye className="h-4 w-4" /><h3 className="font-syne text-sm font-semibold">Awareness</h3></div>
        <p className="font-syne text-3xl font-semibold text-text">{nairaLabel(AD_RATES.awareness.rateKobo)}</p>
        <p className="font-noto text-xs text-muted">per 1,000 viewable impressions (CPM). Clicks are free.</p>
      </div>
      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <div className="mb-2 flex items-center gap-2 text-gold"><MousePointerClick className="h-4 w-4" /><h3 className="font-syne text-sm font-semibold">Traffic</h3></div>
        <p className="font-syne text-3xl font-semibold text-text">{nairaLabel(AD_RATES.traffic.rateKobo)}</p>
        <p className="font-noto text-xs text-muted">per click to your website (CPC). Impressions are free.</p>
      </div>
      <p className="font-noto text-xs text-muted sm:col-span-2">
        Fixed prices, no bidding. Top up from {nairaLabel(AD_MIN_BUDGET_KOBO)}; optional daily limit from {nairaLabel(AD_MIN_DAILY_CAP_KOBO)}.
        {" "}VAT ({AD_VAT_BPS / 100}%) is added at checkout. You only pay for what&apos;s delivered, and unspent budget can be refunded when you end a campaign.
      </p>
    </section>
  );
}

/** /advertise: what ÍléOtaku Ads is and, signed in, the advertiser's campaigns. */
export default function AdvertiseHome() {
  const { user } = useAuth();
  const [campaigns, setCampaigns] = useState<AdCampaign[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    listMyCampaigns().then(setCampaigns).catch((e: Error) => setError(e.message));
  }, [user]);

  const start = user ? "/advertise/new" : loginHref("/advertise/new");

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:py-12">
      <section className="mb-8 overflow-hidden rounded-3xl border border-gold/20 bg-gradient-to-br from-bg2 via-bg3 to-bg2 p-6 sm:p-10">
        <p className="mb-2 inline-flex items-center gap-2 font-noto text-xs font-semibold uppercase tracking-widest text-gold"><Megaphone className="h-4 w-4" /> ÍléOtaku Ads</p>
        <h1 className="font-cinzel text-3xl text-ivory sm:text-4xl">Put your brand in front of readers and viewers</h1>
        <p className="mt-3 max-w-2xl font-noto text-sm text-muted">
          Run ads across the video feed, the home page and our comic and novel readers. Pay as you go, set your own budget,
          and watch impressions, clicks and spend update as they happen. Every ad is reviewed by our team before it runs.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link href={start} className="btn-primary" data-testid="advertise-start">Create a campaign</Link>
          <Link href="/advertise/policy" className="btn-ghost">Ad policy</Link>
        </div>
      </section>

      {user && (
        <section className="mb-10" aria-label="Your campaigns">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-syne text-lg font-semibold text-text">Your campaigns</h2>
            {campaigns && campaigns.length > 0 && <Link href="/advertise/new" className="font-noto text-sm text-clay2 hover:underline">+ New campaign</Link>}
          </div>
          {error ? <p className="font-noto text-sm text-clay2">{error}</p>
            : !campaigns ? <div className="flex justify-center py-10"><Spinner /></div>
            : campaigns.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-muted2 p-8 text-center font-noto text-sm text-muted">
                No campaigns yet. <Link href="/advertise/new" className="text-clay2 underline">Create your first one</Link>.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-bg4">
                <table className="w-full min-w-[640px] text-left font-noto text-sm">
                  <thead className="bg-bg3 text-xs text-muted">
                    <tr><th className="px-4 py-2.5">Campaign</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5 text-right">Impressions</th><th className="px-4 py-2.5 text-right">Clicks</th><th className="px-4 py-2.5 text-right">CTR</th><th className="px-4 py-2.5 text-right">Spent</th><th className="px-4 py-2.5 text-right">Left</th></tr>
                  </thead>
                  <tbody>
                    {campaigns.map((c) => (
                      <tr key={c.id} className="border-t border-bg4 bg-bg2 hover:bg-bg3">
                        <td className="px-4 py-3"><Link href={`/advertise/${c.id}`} className="font-semibold text-text hover:underline" data-testid="campaign-row">{c.name}</Link>
                          <p className="text-[11px] text-muted">{c.objective === "awareness" ? "Awareness · CPM" : "Traffic · CPC"}</p></td>
                        <td className="px-4 py-3"><StatusPill status={c.status} /></td>
                        <td className="px-4 py-3 text-right tabular-nums">{c.impressions.toLocaleString()}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{c.clicks.toLocaleString()}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{(ctr(c.impressions, c.clicks) * 100).toFixed(2)}%</td>
                        <td className="px-4 py-3 text-right tabular-nums">{nairaLabel(c.spentKobo)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{nairaLabel(remainingKobo(c))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </section>
      )}

      <h2 className="mb-3 font-syne text-lg font-semibold text-text">Prices</h2>
      <RateCard />

      <h2 className="mb-3 mt-10 font-syne text-lg font-semibold text-text">Where your ads appear</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {AD_PLACEMENTS.map((p) => (
          <div key={p.id} className="rounded-2xl border border-bg4 bg-bg2 p-4">
            <p className="font-syne text-sm font-semibold text-text">{p.label}</p>
            <p className="font-noto text-xs text-muted">{p.where}</p>
          </div>
        ))}
      </div>

      <h2 className="mb-3 mt-10 font-syne text-lg font-semibold text-text">How it works</h2>
      <ol className="grid gap-3 sm:grid-cols-3">
        {[
          { icon: <Megaphone className="h-5 w-5" />, title: "1. Build your ad", body: "Pick a goal, where it shows, optional genres, then add up to 3 image ads to rotate." },
          { icon: <Wallet className="h-5 w-5" />, title: "2. Add budget & submit", body: "Pay by card through Paystack. Our team reviews every ad, usually within a day." },
          { icon: <BarChart3 className="h-5 w-5" />, title: "3. Track results", body: "Daily impressions, clicks, CTR and spend, by placement and by ad. Pause or top up anytime." },
        ].map((s) => (
          <li key={s.title} className="rounded-2xl border border-bg4 bg-bg2 p-4">
            <div className="mb-2 text-gold">{s.icon}</div>
            <p className="font-syne text-sm font-semibold text-text">{s.title}</p>
            <p className="font-noto text-xs text-muted">{s.body}</p>
          </li>
        ))}
      </ol>

      <p className="mt-10 flex items-start gap-2 rounded-2xl border border-bg4 bg-bg2 p-4 font-noto text-xs text-muted">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
        An impression is counted only when at least half of your ad is on screen for a full second (the industry viewability standard),
        and each person sees the same campaign at most 3 times a day. Platinum and Oba members never see ads.
      </p>
    </div>
  );
}

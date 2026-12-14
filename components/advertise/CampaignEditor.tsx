"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { ImagePlus, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { uploadImage } from "@/lib/cloudinary";
import { createAdCampaign, updateAdCampaign } from "@/lib/adsClient";
import {
  AD_CTAS, AD_MAX_CREATIVES, AD_MAX_GENRES, AD_MIN_BUDGET_KOBO, AD_MIN_DAILY_CAP_KOBO, AD_PLACEMENTS, AD_RATES,
  destinationProblem, estimateResults, nairaLabel,
  type AdCampaign, type AdCampaignInput, type AdCreative, type AdObjective, type AdPlacement,
} from "@/lib/adsConfig";
import { GENRES } from "@/lib/utils";
import AdCreativeView, { type AdVariant } from "@/components/ads/AdCreativeView";
import { Button } from "@/components/ui";

const EMPTY_CREATIVE: AdCreative = { id: "a", brandName: "", headline: "", body: "", imageUrl: "", ctaLabel: "Learn more", destinationUrl: "https://" };
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const PREVIEW: { id: AdPlacement; variant: AdVariant; label: string; box: string }[] = [
  { id: "feed", variant: "immersive", label: "Feed", box: "max-w-xs" },
  { id: "home", variant: "card", label: "Home", box: "max-w-md" },
  { id: "reader", variant: "banner", label: "Between chapters", box: "max-w-sm h-24" },
  { id: "sidebar", variant: "rail", label: "Sidebar", box: "w-36" },
];

function dateInput(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

/** Create or edit a campaign. Money is handled on the campaign page, after saving. */
export default function CampaignEditor({ initial, onSaved }: { initial?: AdCampaign; onSaved?: (c: AdCampaign) => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const [name, setName] = useState(initial?.name ?? "");
  const [objective, setObjective] = useState<AdObjective>(initial?.objective ?? "awareness");
  const [placements, setPlacements] = useState<AdPlacement[]>(initial?.placements ?? ["feed", "home", "reader"]);
  const [genres, setGenres] = useState<string[]>(initial?.genres ?? []);
  const [startAt, setStartAt] = useState(dateInput(initial?.startAt ?? null));
  const [endAt, setEndAt] = useState(dateInput(initial?.endAt ?? null));
  const [dailyCap, setDailyCap] = useState(initial?.dailyCapKobo ? String(initial.dailyCapKobo / 100) : "");
  const [creatives, setCreatives] = useState<AdCreative[]>(initial?.creatives.length ? initial.creatives : [EMPTY_CREATIVE]);
  const [active, setActive] = useState(0);
  const [preview, setPreview] = useState<AdPlacement>("feed");
  const [plannedBudget, setPlannedBudget] = useState("20000");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const locked = Boolean(initial && initial.spentKobo > 0);
  const estimate = useMemo(() => estimateResults(objective, Math.round(Number(plannedBudget) * 100) || 0), [objective, plannedBudget]);
  const creative = creatives[active] ?? creatives[0];
  const reviewWarning = initial && (initial.status === "active" || initial.status === "paused");

  function patchCreative(patch: Partial<AdCreative>) {
    setCreatives((list) => list.map((c, i) => (i === active ? { ...c, ...patch } : c)));
  }

  async function pickImage(file: File | undefined) {
    if (!file || !user) return;
    if (!file.type.startsWith("image/")) return toast.error("Choose an image (JPG, PNG or WebP).");
    if (file.size > MAX_IMAGE_BYTES) return toast.error("Images can be up to 5 MB.");
    setUploading(true);
    try {
      const { secureUrl } = await uploadImage(file, `ads/${user.uid}`);
      patchCreative({ imageUrl: secureUrl });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  function input(): AdCampaignInput {
    const cap = dailyCap.trim() ? Math.round(Number(dailyCap) * 100) : null;
    return {
      name, objective, placements, genres,
      startAt: startAt ? new Date(startAt + "T00:00:00+01:00").toISOString() : null,
      endAt: endAt ? new Date(endAt + "T23:59:59+01:00").toISOString() : null,
      dailyCapKobo: cap,
      creatives: creatives.map((c, i) => ({ ...c, id: "abc"[i] })),
    };
  }

  async function save() {
    setSaving(true);
    try {
      if (initial) {
        const saved = await updateAdCampaign(initial.id, input());
        toast.success(saved.status === "in_review" && reviewWarning ? "Saved. Your changes are back in review." : "Saved.");
        onSaved?.(saved);
      } else {
        const saved = await createAdCampaign(input());
        toast.success("Campaign saved. Add budget and submit it for review.");
        router.push(`/advertise/${saved.id}`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  }

  const linkProblem = creative.destinationUrl && creative.destinationUrl !== "https://" ? destinationProblem(creative.destinationUrl) : null;
  const shownPreview = PREVIEW.find((p) => p.id === preview) ?? PREVIEW[0];
  const previewCreative = {
    ...creative,
    brandName: creative.brandName || "Your brand",
    headline: creative.headline || "Your headline goes here",
    imageUrl: creative.imageUrl || "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="100%" height="100%" fill="#2a2420"/><text x="50%" y="50%" fill="#8a7f72" font-family="sans-serif" font-size="40" text-anchor="middle">Your image</text></svg>'),
    destinationUrl: creative.destinationUrl.startsWith("https://") && !linkProblem ? creative.destinationUrl : "https://example.com",
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="flex flex-col gap-6">
        {reviewWarning && (
          <p className="rounded-xl border border-gold/30 bg-gold/10 p-3 font-noto text-xs text-gold">
            Changing the ads, placements or genres sends this campaign back to review; it stops running until it&apos;s approved again.
          </p>
        )}
        <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <label htmlFor="ad-name" className="font-syne text-xs font-semibold text-muted">Campaign name</label>
          <input id="ad-name" className="input-base mt-1.5 w-full" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. December sale" />

          <p className="mb-2 mt-5 font-syne text-xs font-semibold text-muted">Goal</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {(["awareness", "traffic"] as const).map((o) => (
              <button key={o} type="button" disabled={locked && o !== objective} onClick={() => setObjective(o)} aria-pressed={objective === o}
                className={`rounded-xl border p-3 text-left transition ${objective === o ? "border-clay bg-clay/10" : "border-bg4 hover:border-muted2"} disabled:opacity-40`}>
                <p className="font-syne text-sm font-semibold text-text">{o === "awareness" ? "Awareness" : "Traffic"}</p>
                <p className="font-noto text-xs text-muted">
                  {o === "awareness" ? `Be seen by as many people as possible. ${nairaLabel(AD_RATES.awareness.rateKobo)} per 1,000 views.` : `Send people to your website. ${nairaLabel(AD_RATES.traffic.rateKobo)} per click.`}
                </p>
              </button>
            ))}
          </div>
          {locked && <p className="mt-2 font-noto text-[11px] text-muted">The goal can&apos;t change once a campaign has spent.</p>}
        </section>

        <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <p className="mb-2 font-syne text-xs font-semibold text-muted">Placements</p>
          <div className="flex flex-col gap-2">
            {AD_PLACEMENTS.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-bg4 p-3 hover:border-muted2">
                <input type="checkbox" className="mt-1 accent-[#c0603a]" checked={placements.includes(p.id)}
                  onChange={(e) => setPlacements((list) => (e.target.checked ? [...list, p.id] : list.filter((x) => x !== p.id)))} />
                <span><span className="font-syne text-sm font-semibold text-text">{p.label}</span><span className="block font-noto text-xs text-muted">{p.where}</span></span>
              </label>
            ))}
          </div>

          <p className="mb-1 mt-5 font-syne text-xs font-semibold text-muted">Genres (optional, up to {AD_MAX_GENRES})</p>
          <p className="mb-2 font-noto text-[11px] text-muted">Leave empty to show everywhere. With genres, the ad only shows next to books in those genres in the readers.</p>
          <div className="flex flex-wrap gap-1.5">
            {GENRES.map((g) => {
              const on = genres.includes(g);
              return (
                <button key={g} type="button" aria-pressed={on} disabled={!on && genres.length >= AD_MAX_GENRES}
                  onClick={() => setGenres((list) => (on ? list.filter((x) => x !== g) : [...list, g]))}
                  className={`rounded-full border px-2.5 py-1 font-noto text-xs ${on ? "border-clay bg-clay/20 text-ivory" : "border-bg4 text-muted hover:text-text"} disabled:opacity-40`}>
                  {g}
                </button>
              );
            })}
          </div>
        </section>

        <section className="grid gap-4 rounded-2xl border border-bg4 bg-bg2 p-5 sm:grid-cols-3">
          <div>
            <label htmlFor="ad-start" className="font-syne text-xs font-semibold text-muted">Start (optional)</label>
            <input id="ad-start" type="date" className="input-base mt-1.5 w-full" value={startAt} onChange={(e) => setStartAt(e.target.value)} />
          </div>
          <div>
            <label htmlFor="ad-end" className="font-syne text-xs font-semibold text-muted">End (optional)</label>
            <input id="ad-end" type="date" className="input-base mt-1.5 w-full" value={endAt} onChange={(e) => setEndAt(e.target.value)} />
          </div>
          <div>
            <label htmlFor="ad-cap" className="font-syne text-xs font-semibold text-muted">Daily limit ₦ (optional)</label>
            <input id="ad-cap" inputMode="numeric" className="input-base mt-1.5 w-full" value={dailyCap} onChange={(e) => setDailyCap(e.target.value.replace(/[^\d]/g, ""))}
              placeholder={`min ${(AD_MIN_DAILY_CAP_KOBO / 100).toLocaleString()}`} />
          </div>
          <p className="font-noto text-[11px] text-muted sm:col-span-3">Days run on West Africa Time. Without an end date, the campaign runs until its budget is spent.</p>
        </section>

        <section className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <p className="mr-auto font-syne text-xs font-semibold text-muted">Ads (rotated evenly; compare them on the results page)</p>
            {creatives.map((_, i) => (
              <button key={i} type="button" onClick={() => setActive(i)}
                className={`rounded-full px-3 py-1 font-syne text-xs font-semibold ${i === active ? "bg-clay text-ivory" : "bg-bg3 text-muted"}`}>Ad {"ABC"[i]}</button>
            ))}
            {creatives.length < AD_MAX_CREATIVES && (
              <button type="button" onClick={() => { setCreatives((l) => [...l, { ...creatives[active], id: "abc"[l.length] }]); setActive(creatives.length); }}
                className="inline-flex items-center gap-1 rounded-full border border-bg4 px-3 py-1 font-noto text-xs text-muted hover:text-text"><Plus className="h-3 w-3" /> Add a version</button>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <span className="font-syne text-xs font-semibold text-muted">Image</span>
              <label className="mt-1.5 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-muted2 p-3 hover:border-clay">
                {creative.imageUrl ? <img src={creative.imageUrl} alt="" className="h-16 w-16 rounded-lg object-cover" /> : <ImagePlus className="h-8 w-8 text-muted" />}
                <span className="font-noto text-xs text-muted">{uploading ? "Uploading…" : "Upload an image. Square or 4:5 works best in every placement. Max 5 MB."}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" data-testid="ad-image-input" onChange={(e) => pickImage(e.target.files?.[0])} />
              </label>
            </div>
            <div>
              <label htmlFor="ad-brand" className="font-syne text-xs font-semibold text-muted">Brand name</label>
              <input id="ad-brand" className="input-base mt-1.5 w-full" maxLength={40} value={creative.brandName} onChange={(e) => patchCreative({ brandName: e.target.value })} />
            </div>
            <div>
              <label htmlFor="ad-cta" className="font-syne text-xs font-semibold text-muted">Button</label>
              <select id="ad-cta" className="input-base mt-1.5 w-full" value={creative.ctaLabel} onChange={(e) => patchCreative({ ctaLabel: e.target.value as AdCreative["ctaLabel"] })}>
                {AD_CTAS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ad-headline" className="font-syne text-xs font-semibold text-muted">Headline <span className="font-normal">({creative.headline.length}/60)</span></label>
              <input id="ad-headline" className="input-base mt-1.5 w-full" maxLength={60} value={creative.headline} onChange={(e) => patchCreative({ headline: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ad-body" className="font-syne text-xs font-semibold text-muted">Text (optional) <span className="font-normal">({creative.body.length}/140)</span></label>
              <textarea id="ad-body" rows={2} className="input-base mt-1.5 w-full" maxLength={140} value={creative.body} onChange={(e) => patchCreative({ body: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ad-url" className="font-syne text-xs font-semibold text-muted">Website link</label>
              <input id="ad-url" className="input-base mt-1.5 w-full" maxLength={500} value={creative.destinationUrl} onChange={(e) => patchCreative({ destinationUrl: e.target.value.trim() })} placeholder="https://" />
              {linkProblem && <p className="mt-1 font-noto text-xs text-clay2">{linkProblem}</p>}
            </div>
          </div>
          {creatives.length > 1 && (
            <button type="button" onClick={() => { setCreatives((l) => l.filter((_, i) => i !== active)); setActive(0); }}
              className="mt-3 inline-flex items-center gap-1 font-noto text-xs text-clay2 hover:underline"><Trash2 className="h-3 w-3" /> Remove Ad {"ABC"[active]}</button>
          )}
        </section>

        <div className="flex flex-wrap gap-3">
          <Button onClick={save} loading={saving} disabled={uploading} data-testid="save-campaign">{initial ? "Save changes" : "Save campaign"}</Button>
          {!initial && <p className="self-center font-noto text-xs text-muted">Next: add budget and submit for review.</p>}
        </div>
      </div>

      <aside className="flex flex-col gap-4 lg:sticky lg:top-20 lg:self-start">
        <section className="rounded-2xl border border-bg4 bg-bg2 p-4">
          <p className="mb-2 font-syne text-xs font-semibold text-muted">Preview</p>
          <div className="mb-3 flex flex-wrap gap-1">
            {PREVIEW.map((p) => (
              <button key={p.id} type="button" onClick={() => setPreview(p.id)}
                className={`rounded-full px-2.5 py-1 font-noto text-[11px] ${preview === p.id ? "bg-clay text-ivory" : "bg-bg3 text-muted"}`}>{p.label}</button>
            ))}
          </div>
          <div className="flex justify-center rounded-xl bg-bg p-3">
            <div className={`w-full ${shownPreview.box}`}>
              <AdCreativeView creative={previewCreative} variant={shownPreview.variant} testId="ad-preview" className="h-full w-full"
                onClick={() => undefined} />
            </div>
          </div>
          {!placements.includes(preview) && <p className="mt-2 font-noto text-[11px] text-muted">This placement isn&apos;t selected.</p>}
        </section>
        {!initial && (
          <section className="rounded-2xl border border-bg4 bg-bg2 p-4">
            <label htmlFor="ad-plan" className="font-syne text-xs font-semibold text-muted">Plan a budget (₦)</label>
            <input id="ad-plan" inputMode="numeric" className="input-base mt-1.5 w-full" value={plannedBudget} onChange={(e) => setPlannedBudget(e.target.value.replace(/[^\d]/g, ""))} />
            <p className="mt-3 font-noto text-xs text-muted">Estimated results</p>
            <p className="font-syne text-2xl font-semibold text-text">{estimate.impressions.toLocaleString()} <span className="font-noto text-xs text-muted">viewable impressions</span></p>
            <p className="font-syne text-lg font-semibold text-text">~{estimate.clicks.toLocaleString()} <span className="font-noto text-xs text-muted">clicks</span></p>
            <p className="mt-2 font-noto text-[11px] text-muted">
              {objective === "awareness" ? "Impressions are what you pay for; clicks assume a typical 0.6% click rate." : "Clicks are what you pay for; impressions assume a typical 0.8% click rate."}
              {" "}Minimum top-up {nairaLabel(AD_MIN_BUDGET_KOBO)}. Nothing is charged until you add budget.
            </p>
          </section>
        )}
      </aside>
    </div>
  );
}

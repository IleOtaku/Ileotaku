"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import Link from "next/link";
import toast from "react-hot-toast";
import { Eye, Globe2, Loader2, Star, Trash2, TriangleAlert } from "lucide-react";
import { Modal } from "@/components/ui";
import { adminDeleteSeries, getCreatorWorkById, toggleWorkFlags } from "@/lib/admin";
import { getOptimizedImageUrl } from "@/lib/cloudinary";
import { formatTime } from "@/lib/utils";
import type { CreatorWork, PublishedSeries } from "@/types";
import { FREE_CREATOR_CHAPTERS, isLicensedWork, licensedPricingProblem, MAX_CREATOR_CHAPTER_PRICE } from "@/lib/chapterPricing";
import ReviewSeriesModal from "./ReviewSeriesModal";

export interface ApprovedWorkCardProps {
  series: PublishedSeries;
  onUpdated: (workId: string, patch: Partial<PublishedSeries>) => void;
  onDeleted: (workId: string) => void;
}

/**
 * One live/published series in the admin Approved tab — Sprint "Polish-2" Part 2 rewrite: this
 * used to take a `CreatorWork` sourced from `getWorksByStatus("approved")`, a query that always
 * came back empty (see lib/admin.ts's getApprovedSeriesForAdmin doc comment for why). Now sourced
 * from `publishedSeries` directly, with the paired `creatorWorks` doc fetched alongside for the
 * "Submitted" date and revenue figure that publishedSeries doesn't itself carry.
 */
export default function ApprovedWorkCard({ series, onUpdated, onDeleted }: ApprovedWorkCardProps) {
  const { user } = useAuth();
  const [priceMode, setPriceMode] = useState<"creator" | "free" | "fixed">("creator");
  const [fixedPrice, setFixedPrice] = useState(0);
  const [priceLocked, setPriceLocked] = useState(false);
  const [savingPrice, setSavingPrice] = useState(false);
  const [creatorWork, setCreatorWork] = useState<CreatorWork | null>(null);
  const [saving, setSaving] = useState<"featured" | "african" | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const policy = series;
    setPriceMode(policy.pricingMode ?? (isLicensedWork(policy) ? "free" : "creator"));
    setFixedPrice(policy.fixedChapterPrice ?? 0);
    setPriceLocked(policy.pricingLockedByAdmin === true);
    getCreatorWorkById(series.id).then(setCreatorWork);
  }, [series.id]);

  async function toggle(flag: "isFeatured" | "isAfricanOriginal", key: "featured" | "african") {
    setSaving(key);
    try {
      const next = !(flag === "isFeatured" ? series.isFeatured : creatorWork?.isAfricanOriginal);
      await toggleWorkFlags(series.id, { [flag]: next });
      if (flag === "isFeatured") onUpdated(series.id, { isFeatured: next });
      setCreatorWork((prev) => (prev ? { ...prev, [flag]: next } : prev));
    } catch {
      toast.error("Couldn't update this flag.");
    } finally {
      setSaving(null);
    }
  }

  const licensed = isLicensedWork(series);
  const saleProblem = licensed ? licensedPricingProblem(series) : null;

  async function savePricing() {
    if (!user) return;
    setSavingPrice(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/works/pricing", { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ workId: series.id, mode: priceMode, price: fixedPrice, locked: priceLocked }) });
      const result = await res.json();
      if (!res.ok) throw new Error(result.message || "Price update failed.");
      onUpdated(series.id, result);
      toast.success("Chapter pricing updated.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update pricing.");
    } finally { setSavingPrice(false); }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      await adminDeleteSeries(series);
      toast.success(`"${series.title}" has been deleted.`);
      setDeleteOpen(false);
      onDeleted(series.id);
    } catch {
      toast.error("Couldn't delete this series. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-4 sm:p-5">
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 sm:grid-cols-[4rem_minmax(0,1fr)] xl:grid-cols-[4rem_minmax(0,1fr)_auto]">
        <div className="h-24 w-16 shrink-0 overflow-hidden rounded-xl bg-bg3">
        {series.coverImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img loading="lazy" src={getOptimizedImageUrl(series.coverImage, 200)} alt={series.title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center font-cinzel text-xl text-muted">
            {series.title.charAt(0).toUpperCase()}
          </div>
        )}
      </div>

        <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="break-words font-syne text-sm font-semibold leading-relaxed text-text">{series.title}</h3>
          {series.isHidden && (
            <span className="rounded-full bg-clay/15 px-2 py-0.5 font-syne text-[10px] font-semibold text-clay2">
              Suspended
            </span>
          )}
        </div>
        <Link
          href={series.authorHandle ? `/creator/${series.authorHandle}` : `/profile/${series.authorId}`}
          className="font-noto text-xs text-muted hover:text-gold hover:underline"
        >
          by {series.authorName}
        </Link>
        {series.genres.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {series.genres.slice(0, 4).map((g) => (
              <span key={g} className="rounded-full bg-bg3 px-2 py-0.5 font-noto text-[10px] text-muted">
                {g}
              </span>
            ))}
          </div>
        )}
        <p className="mt-1.5 font-noto text-[11px] text-muted">
          {series.chapterCount} chapter{series.chapterCount === 1 ? "" : "s"} · {series.totalReads.toLocaleString()} reads
          {creatorWork && <> · Submitted {formatTime(creatorWork.createdAt)}</>}
          {series.publishedAt && <> · Approved {formatTime(series.publishedAt)}</>}
        </p>
      </div>

      <div className="flex flex-wrap items-start gap-2 sm:col-span-2 xl:col-span-1 xl:max-w-[330px] xl:justify-end">
        <button
          type="button"
          onClick={() => toggle("isFeatured", "featured")}
          disabled={saving !== null}
          className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-noto text-xs font-semibold transition-colors disabled:opacity-50 ${
            series.isFeatured ? "border-gold bg-gold/15 text-gold" : "border-muted2 text-muted hover:text-text"
          }`}
        >
          {saving === "featured" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Star className="h-3.5 w-3.5" />}
          Featured
        </button>
        <button
          type="button"
          onClick={() => toggle("isAfricanOriginal", "african")}
          disabled={saving !== null}
          className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-noto text-xs font-semibold transition-colors disabled:opacity-50 ${
            creatorWork?.isAfricanOriginal ? "border-green2 bg-green/15 text-green2" : "border-muted2 text-muted hover:text-text"
          }`}
        >
          {saving === "african" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe2 className="h-3.5 w-3.5" />}
          African Original
        </button>
        <button
          type="button"
          onClick={() => setReviewOpen(true)}
          className="flex items-center gap-1.5 rounded-full border border-muted2 px-3 py-1.5 font-noto text-xs font-semibold text-muted hover:text-text"
        >
          <Eye className="h-3.5 w-3.5" /> Review
        </button>
        <button
          type="button"
          onClick={() => setDeleteOpen(true)}
          className="flex items-center gap-1.5 rounded-full border border-clay/40 px-3 py-1.5 font-noto text-xs font-semibold text-clay2 hover:bg-clay/10"
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete
        </button>
      </div>

      </div>

      <div className="min-w-0 w-full rounded-xl border border-gold/20 bg-bg3 p-3" data-testid="pricing-policy">
        <p className="mb-2 font-syne text-xs font-semibold text-text">Chapter pricing policy</p>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Chapter pricing mode" className="input-base min-w-36" value={priceMode} onChange={(e) => setPriceMode(e.target.value as typeof priceMode)}>
            {!licensed && <option value="creator">Creator prices</option>}
            <option value="free">Make all free</option>
            <option value="fixed" disabled={licensed && !!saleProblem}>Fixed price</option>
          </select>
          {priceMode === "fixed" && <input aria-label="Fixed price in coins" className="input-base w-24" type="number" min={0} max={MAX_CREATOR_CHAPTER_PRICE} value={fixedPrice} onChange={(e) => setFixedPrice(Number(e.target.value))} />}
          {!licensed && <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={priceLocked} onChange={(e) => setPriceLocked(e.target.checked)} /> Lock against creator edits</label>}
          <button type="button" disabled={savingPrice} onClick={savePricing} className="rounded-lg bg-gold px-3 py-2 text-xs font-semibold text-bg disabled:opacity-50">{savingPrice ? "Saving…" : "Apply pricing"}</button>
        </div>
        {licensed ? (
          <p className="mt-2 text-xs text-muted" data-testid="licensed-pricing-note">
            {series.isPublicDomain || series.source === "public_domain" || series.isClassic ? "Public domain" : `Licence: ${series.license || "not stated"}`}.
            {" "}Chapters {FREE_CREATOR_CHAPTERS + 1}+ cost the fixed price; the first {FREE_CREATOR_CHAPTERS} stay free. There&apos;s no creator on ÍléOtaku, so what readers pay stays with the platform.
            {saleProblem && <span className="mt-1 block text-clay2">{saleProblem}</span>}
          </p>
        ) : (
          <p className="mt-2 text-xs text-muted">First five chapters remain free. Locked pricing overrides individual chapter prices.</p>
        )}
      </div>
      <ReviewSeriesModal
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        series={series}
        creatorWork={creatorWork}
        onSuspendedChanged={(workId, isHidden) => onUpdated(workId, { isHidden })}
      />

      <Modal open={deleteOpen} onClose={() => (deleting ? null : setDeleteOpen(false))} title="Delete Series">
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-xl border border-clay/40 bg-clay/10 p-4">
            <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-clay2" />
            <p className="font-noto text-sm text-text">
              Permanently delete {series.title}? This removes all chapters and reader access.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDeleteOpen(false)} disabled={deleting} className="btn-ghost">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="rounded-lg bg-red-900 px-4 py-2 font-syne text-sm font-semibold text-red-100 hover:bg-red-800 disabled:opacity-40"
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Delete Permanently"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

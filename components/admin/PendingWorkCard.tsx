"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { BookOpen, Check, ChevronDown, ChevronUp, Loader2, MessageSquareWarning, X } from "lucide-react";
import { approveWork, rejectWork, requestWorkChanges } from "@/lib/admin";
import { getChapterDrafts } from "@/lib/publishedSeries";
import type { ChapterDraft } from "@/types";
import { getOptimizedImageUrl } from "@/lib/cloudinary";
import { formatTime } from "@/lib/utils";
import type { CreatorWork } from "@/types";
import WorkFeedbackModal from "./WorkFeedbackModal";

export interface PendingWorkCardProps {
  work: CreatorWork;
  authorName: string;
  onResolved: (workId: string) => void;
}

type Processing = "approve" | "reject" | "changes" | null;

/** One pending submission awaiting admin review — Approve / Reject (feedback modal) /
 * Request Changes (feedback modal, stays in the pending queue with a note attached). */
const AGE_RATINGS = ["G", "PG", "PG-13", "R"] as const;

export default function PendingWorkCard({ work, authorName, onResolved }: PendingWorkCardProps) {
  const [processing, setProcessing] = useState<Processing>(null);
  const [chapters, setChapters] = useState<ChapterDraft[]>([]);
  const [chaptersLoading, setChaptersLoading] = useState(true);
  const [chapterError, setChapterError] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [selectedChapter, setSelectedChapter] = useState<string | null>(null);
  const [hasReviewedSample, setHasReviewedSample] = useState(false);
  useEffect(() => {
    let active = true;
    getChapterDrafts(work.id, { strict: true })
      .then(drafts => { if (active) { setChapters(drafts.sort((a, b) => a.chapterNumber - b.chapterNumber)); setChapterError(null); } })
      .catch(() => { if (active) setChapterError("Could not load private review chapters. Retry before deciding."); })
      .finally(() => { if (active) setChaptersLoading(false); });
    return () => { active = false; };
  }, [work.id]);
  const selected = chapters.find(ch => ch.id === selectedChapter) ?? chapters[0];
  const [modal, setModal] = useState<"reject" | "changes" | null>(null);
  // Missing Features sprint, Part 18 — the age gate can't filter R-rated content without a rating
  // actually being set, so this starts unselected and Approve stays disabled until one is picked.
  const [ageRating, setAgeRating] = useState<(typeof AGE_RATINGS)[number] | "">("");

  // Shown under the buttons: a disabled button's tooltip never appears on a phone.
  const approveBlocker = chaptersLoading ? "Loading review chapters…"
    : chapterError ? "Couldn't load the review chapters."
    : chapters.length === 0 ? "Can't approve yet: the creator hasn't submitted a review chapter."
    : !hasReviewedSample ? "Open and read the sample chapters to approve."
    : !ageRating ? "Choose a content rating to approve."
    : null;

  async function handleApprove() {
    if (!ageRating || chaptersLoading || chapterError || chapters.length === 0 || !hasReviewedSample) {
      toast.error("Read at least one submitted chapter before approving this work.");
      return;
    }
    setProcessing("approve");
    try {
      await approveWork(work.id, work.creatorId, work.title, ageRating);
      toast.success("Work approved.");
      onResolved(work.id);
    } catch {
      toast.error("Couldn't approve this work. Please try again.");
      setProcessing(null);
    }
  }

  async function handleReject(feedback: string) {
    setProcessing("reject");
    try {
      await rejectWork(work.id, work.creatorId, work.title, feedback);
      toast.success("Work rejected — the creator has been notified.");
      setModal(null);
      onResolved(work.id);
    } catch {
      toast.error("Couldn't reject this work. Please try again.");
      setProcessing(null);
    }
  }

  async function handleRequestChanges(feedback: string) {
    setProcessing("changes");
    try {
      await requestWorkChanges(work.id, work.creatorId, work.title, feedback);
      toast.success("Change request sent to the creator.");
      setModal(null);
      // Not resolved — it stays in the pending queue. Just clear the busy state.
      setProcessing(null);
    } catch {
      toast.error("Couldn't send this request. Please try again.");
      setProcessing(null);
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-bg4 bg-bg2 p-4 sm:flex-row">
      <div className="h-32 w-24 shrink-0 overflow-hidden rounded-xl bg-bg3">
        {work.coverURL ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            loading="lazy" src={getOptimizedImageUrl(work.coverURL, 200)} alt={work.title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center font-cinzel text-2xl text-muted">
            {work.title.charAt(0).toUpperCase()}
          </div>
        )}
      </div>

      <div className="flex-1">
        <h3 className="font-syne text-base font-semibold text-text">{work.title}</h3>
        <p className="font-noto text-xs text-muted">by {authorName}</p>
        <p className="mt-2 line-clamp-2 font-noto text-sm text-muted">{work.description}</p>
        {work.genres.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {work.genres.map((g) => (
              <span key={g} className="rounded-full bg-bg3 px-2 py-0.5 font-noto text-[10px] text-muted">
                {g}
              </span>
            ))}
          </div>
        )}
        {work.rejectionReason && (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-dashed border-gold/40 bg-gold/5 p-2 font-noto text-xs text-gold">
            <MessageSquareWarning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Changes requested: {work.rejectionReason}
          </p>
        )}
        <p className="mt-2 font-noto text-[11px] text-muted">Submitted {formatTime(work.createdAt)}</p>
        <div className="mt-4 overflow-hidden rounded-xl border border-bg4 bg-bg3">
          <button type="button" onClick={() => setReviewOpen(v => !v)}
            className="flex w-full items-center justify-between gap-3 p-3 text-left font-syne text-sm text-text">
            <span className="flex items-center gap-2"><BookOpen className="h-4 w-4 text-gold" />
              {chaptersLoading ? "Loading review chapters..." : chapterError ?? (chapters.length ? chapters.length + " private review chapter(s)" : "No review chapters submitted")}
            </span>
            {reviewOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {reviewOpen && (
            <div className="border-t border-bg4 p-3">
              {chapters.length === 0 ? <p className="font-noto text-xs text-muted">Ask the creator to add at least one prose or comic chapter for evaluation.</p> : (
                <>
                  <div className="mb-3 flex flex-wrap gap-2">
                    {chapters.map(ch => <button key={ch.id} type="button" onClick={() => { setSelectedChapter(ch.id); setHasReviewedSample(true); }}
                      className={"rounded-lg border px-3 py-2 font-noto text-xs " + (selected?.id === ch.id ? "border-clay bg-clay/10 text-text" : "border-bg4 text-muted")}>
                      {ch.chapterNumber}. {ch.title || "Untitled"}
                    </button>)}
                  </div>
                  {selected && <div className="max-h-[420px] overflow-y-auto rounded-xl border border-bg4 bg-bg2 p-4" onScroll={() => setHasReviewedSample(true)}>
                    <h4 className="mb-4 font-cinzel text-lg text-text">Chapter {selected.chapterNumber}: {selected.title}</h4>
                    {typeof selected.content === "string"
                      ? <article className="whitespace-pre-wrap break-words font-serif text-base leading-relaxed text-text">{selected.content}</article>
                      : <div className="flex flex-col gap-3">{selected.images.map((image, index) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={image + index} src={image} loading="lazy" alt={"Page " + (index + 1)} className="mx-auto max-h-[900px] max-w-full object-contain" />
                        ))}</div>}
                  </div>}
                  <p className="mt-2 font-noto text-[11px] text-muted">Reviewer-only preview. These chapters are still private; approval does not automatically publish them.</p>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex w-full shrink-0 flex-col gap-2 sm:w-48">
        <label className="flex flex-col gap-1 font-noto text-xs text-muted">
          Content rating
          <select
            value={ageRating}
            onChange={(e) => setAgeRating(e.target.value as (typeof AGE_RATINGS)[number])}
            className="input-base w-full py-2 text-sm"
          >
            <option value="" disabled>
              Choose a rating…
            </option>
            {AGE_RATINGS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-1">
          <button
            type="button"
            onClick={handleApprove}
            disabled={processing !== null || !!approveBlocker}
            className="col-span-2 inline-flex w-full items-center justify-center gap-2 rounded-full bg-green px-4 py-2.5 font-syne text-sm font-semibold text-ivory transition-colors hover:bg-green2 disabled:cursor-not-allowed disabled:opacity-50 sm:col-span-1"
          >
            {processing === "approve" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            Approve
          </button>
          <button
            type="button"
            onClick={() => setModal("changes")}
            disabled={processing !== null}
            className="btn-ghost w-full justify-center whitespace-nowrap px-3 text-sm disabled:opacity-50"
          >
            Request changes
          </button>
          <button
            type="button"
            onClick={() => setModal("reject")}
            disabled={processing !== null}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-red-600 px-3 py-2 font-syne text-sm font-semibold text-ivory transition-colors hover:bg-red-500 disabled:opacity-50"
          >
            {processing === "reject" ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
            Reject
          </button>
        </div>
        {approveBlocker && <p className="font-noto text-xs leading-snug text-muted">{approveBlocker}</p>}
      </div>

      <WorkFeedbackModal
        open={modal === "reject"}
        onClose={() => setModal(null)}
        title="Reject this work"
        confirmLabel="Reject & Notify"
        submitting={processing === "reject"}
        onSubmit={handleReject}
      />
      <WorkFeedbackModal
        open={modal === "changes"}
        onClose={() => setModal(null)}
        title="Request changes"
        confirmLabel="Send Request"
        submitting={processing === "changes"}
        onSubmit={handleRequestChanges}
      />
    </div>
  );
}

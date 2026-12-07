"use client";

import { canPriceChapters } from "@/lib/chapterPricing";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { ImagePlus, Loader2 } from "lucide-react";
import { Modal } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { db } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore";
import { uploadImage } from "@/lib/cloudinary";
import { updateSeriesDetails } from "@/lib/publishedSeries";
import { GENRES } from "@/lib/utils";
import type { CreatorWork } from "@/types";

export interface EditSeriesModalProps {
  open: boolean;
  onClose: () => void;
  work: CreatorWork | null;
  onSaved: (patch: Partial<CreatorWork>) => void;
}

const CONTENT_RATINGS = ["All Ages", "Teen", "Mature"];
const SCHEDULE_OPTIONS = ["Daily", "Weekly", "Bi-weekly", "Monthly", "Irregular"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Edits a work's series-level details (title, synopsis, genres, cover, update schedule, content
 * rating) — writes go through updateSeriesDetails() (lib/publishedSeries.ts), which keeps
 * creatorWorks and publishedSeries in sync so the change reflects on the public manga page and
 * in the reader immediately, not just the dashboard. */
const CONTENT_WARNING_OPTIONS = [
  "Violence",
  "Gore",
  "Death",
  "Grief",
  "Abuse",
  "Mental Health",
  "Sexual Content",
  "Substance Use",
  "Flashing Lights",
  "Body Horror",
  "Other",
];

/** Best-effort split of a free-text `updateSchedule` string ("Weekly on Fridays") back into the
 * structured frequency + day this modal edits with — anything that doesn't match one of the 5
 * frequencies (an older, truly freehand value) falls back to "Irregular" rather than crashing. */
function parseSchedule(text: string): { frequency: string; day: string } {
  const match = SCHEDULE_OPTIONS.find((f) => text.startsWith(f));
  if (!match) return { frequency: text ? "Irregular" : "", day: "" };
  const dayMatch = WEEKDAYS.find((d) => text.includes(d));
  return { frequency: match, day: dayMatch ?? "" };
}

export default function EditSeriesModal({ open, onClose, work, onSaved }: EditSeriesModalProps) {
  const { user, profile } = useAuth();
  const [pricingMode, setPricingMode] = useState<"creator" | "free" | "fixed">("creator");
  const [fixedPrice, setFixedPrice] = useState(0);
  const [pricingLocked, setPricingLocked] = useState(false);
  const [savingPricing, setSavingPricing] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [genres, setGenres] = useState<string[]>([]);
  const [scheduleFrequency, setScheduleFrequency] = useState("");
  const [scheduleDay, setScheduleDay] = useState("Monday");
  const [nextChapterExpected, setNextChapterExpected] = useState("");
  const [contentRating, setContentRating] = useState("");
  const [contentWarnings, setContentWarnings] = useState<string[]>([]);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Re-seeds the form from `work` every time a different (or the same, freshly-fetched) work is
  // opened for editing — this modal is mounted once and reused across cards, not remounted per
  // work, so it can't rely on initial useState values alone.
  useEffect(() => {
    if (!work) return;
    setTitle(work.title);
    setDescription(work.description);
    setGenres(work.genres);
    const parsed = parseSchedule(work.updateSchedule ?? "");
    setScheduleFrequency(parsed.frequency);
    if (parsed.day) setScheduleDay(parsed.day);
    setNextChapterExpected(work.nextChapterExpected?.slice(0, 10) ?? "");
    setContentRating(work.contentRating ?? "");
    setContentWarnings(work.contentWarnings ?? []);
    setCoverFile(null);
    setCoverPreviewUrl(null);
  }, [work]);

  useEffect(() => {
    if (!open || !work?.id) return;
    let active = true;
    getDoc(doc(db, "publishedSeries", work.id)).then((snap) => {
      if (!active || !snap.exists()) return;
      const p = snap.data();
      setPricingMode(p.pricingMode ?? "creator");
      setFixedPrice(p.fixedChapterPrice ?? 0);
      setPricingLocked(p.pricingLockedByAdmin === true);
    }).catch(() => {});
    return () => { active = false; };
  }, [open, work?.id]);

  async function saveBookPricing() {
    if (!work || !user || pricingLocked) return;
    setSavingPricing(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/works/pricing", { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ workId: work.id, mode: pricingMode, price: fixedPrice }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "Could not change pricing.");
      toast.success("Book pricing updated.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update pricing.");
    } finally { setSavingPricing(false); }
  }

  function toggleWarning(w: string) {
    setContentWarnings((current) => (current.includes(w) ? current.filter((x) => x !== w) : [...current, w]));
  }

  function toggleGenre(genre: string) {
    setGenres((current) => (current.includes(genre) ? current.filter((g) => g !== genre) : [...current, genre]));
  }

  function handleCoverChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCoverFile(file);
    setCoverPreviewUrl(URL.createObjectURL(file));
  }

  function handleClose() {
    if (saving) return;
    if (coverPreviewUrl) URL.revokeObjectURL(coverPreviewUrl);
    onClose();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!work) return;
    if (!title.trim() || !description.trim()) {
      toast.error("Title and description are required.");
      return;
    }
    setSaving(true);
    try {
      let coverURL: string | undefined;
      if (coverFile) {
        const uploaded = await uploadImage(coverFile, `covers/${work.creatorId}`);
        coverURL = uploaded.secureUrl;
      }

      const updateSchedule = scheduleFrequency
        ? scheduleFrequency === "Weekly"
          ? `Weekly on ${scheduleDay}s`
          : scheduleFrequency
        : undefined;

      const patch = {
        title: title.trim(),
        description: description.trim(),
        genres,
        updateSchedule,
        nextChapterExpected: nextChapterExpected || undefined,
        contentRating: contentRating || undefined,
        contentWarnings,
        ...(coverURL ? { coverURL } : {}),
      };
      await updateSeriesDetails(work.id, patch);
      toast.success("Series updated.");
      onSaved(patch);
      handleClose();
    } catch {
      toast.error("Couldn't save these changes. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={handleClose} title="Edit Series">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div>
          <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Title</label>
          <input className="input-base" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </div>

        <div>
          <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Synopsis</label>
          <textarea
            className="input-base min-h-24 resize-none"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
          />
        </div>

        <div>
          <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Genres</label>
          <div className="flex flex-wrap gap-2">
            {GENRES.map((genre) => {
              const active = genres.includes(genre);
              return (
                <button
                  key={genre}
                  type="button"
                  onClick={() => toggleGenre(genre)}
                  className={`rounded-full border px-3 py-1.5 font-noto text-xs transition-colors ${
                    active ? "border-clay bg-clay text-ivory" : "border-muted2 bg-bg3 text-muted hover:text-text"
                  }`}
                >
                  {genre}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Update Schedule</label>
            <select className="input-base" value={scheduleFrequency} onChange={(e) => setScheduleFrequency(e.target.value)}>
              <option value="">Unset</option>
              {SCHEDULE_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Content Rating</label>
            <select
              className="input-base"
              value={contentRating}
              onChange={(e) => setContentRating(e.target.value)}
            >
              <option value="">Unset</option>
              {CONTENT_RATINGS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {scheduleFrequency === "Weekly" && (
            <div>
              <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Which day</label>
              <select className="input-base" value={scheduleDay} onChange={(e) => setScheduleDay(e.target.value)}>
                {WEEKDAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Next chapter expected</label>
            <input
              type="date"
              className="input-base"
              value={nextChapterExpected}
              onChange={(e) => setNextChapterExpected(e.target.value)}
            />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Content Warnings</label>
          <div className="flex flex-wrap gap-2">
            {CONTENT_WARNING_OPTIONS.map((w) => {
              const active = contentWarnings.includes(w);
              return (
                <button
                  key={w}
                  type="button"
                  onClick={() => toggleWarning(w)}
                  className={`rounded-full border px-3 py-1.5 font-noto text-xs transition-colors ${
                    active ? "border-clay bg-clay text-ivory" : "border-muted2 bg-bg3 text-muted hover:text-text"
                  }`}
                >
                  {w}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block font-syne text-xs font-semibold text-muted">Cover Image</label>
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-muted2 bg-bg3 py-8 text-center transition-colors hover:border-gold">
            {coverPreviewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img loading="lazy" src={coverPreviewUrl} alt="Cover preview" className="h-32 rounded-lg object-cover" />
            ) : work?.coverURL ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img loading="lazy" src={work.coverURL} alt="Current cover" className="h-32 rounded-lg object-cover" />
            ) : (
              <>
                <ImagePlus className="h-6 w-6 text-muted" />
                <span className="font-noto text-xs text-muted">Click to change cover image</span>
              </>
            )}
            <input type="file" accept="image/*" onChange={handleCoverChange} className="hidden" />
          </label>
        </div>

        {work?.status === "approved" && (
          <section className="rounded-xl border border-gold/25 p-4">
            <h3 className="mb-2 font-syne text-sm font-semibold text-text">Book chapter pricing</h3>
            {pricingLocked ? (
              <p className="text-xs text-clay2">An administrator has locked pricing for this work. Contact staff to request a change.</p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <select aria-label="Book pricing mode" className="input-base" value={pricingMode}
                  onChange={(e) => setPricingMode(e.target.value as typeof pricingMode)}>
                  <option value="creator">Individual chapter prices</option>
                  <option value="free">Remove all prices</option>
                  <option value="fixed" disabled={!canPriceChapters(profile) && pricingMode !== "fixed"}>Set fixed chapter price</option>
                </select>
                {pricingMode === "fixed" && <input aria-label="Fixed chapter price" className="input-base w-24" type="number" min={0} max={15}
                  value={fixedPrice} onChange={(e) => setFixedPrice(Number(e.target.value))} />}
                <button type="button" onClick={saveBookPricing} disabled={savingPricing}
                  className="rounded-lg bg-gold px-3 py-2 text-xs font-semibold text-bg disabled:opacity-50">
                  {savingPricing ? "Saving…" : "Apply pricing"}
                </button>
              </div>
            )}
            <p className="mt-2 text-xs text-muted">
              {canPriceChapters(profile)
                ? "The first five chapters stay free."
                : "Your book is free to read until monetisation is on. See the checklist in your Creator Studio."}
            </p>
          </section>
        )}
        <button type="submit" disabled={saving} className="btn-primary mt-2 w-full">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save Changes"}
        </button>
      </form>
    </Modal>
  );
}

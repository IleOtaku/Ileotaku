"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import CommentSection from "./CommentSection";

export interface ChapterCommentTarget {
  /** The bare chapter doc id CommentSection stores comments under — for a manga-format work whose
   * chapter ids are the composite "creator:{workId}:{chapterDocId}", the caller strips that prefix
   * before handing chapters here, so this component never needs to know about that encoding. */
  id: string;
  label: string;
}

/**
 * Missing Features sprint, Part 4 — "Series Comments" / "Chapter Comments" tabs, shared by both
 * series detail pages (manga-format's MangaDetailClient and prose's ProseDetailClient). Chapter
 * Comments starts collapsed behind a spoiler-warning button (unlike the reader's own copy of this
 * same chapter thread, which a reader has necessarily already read past that chapter to reach) and
 * offers a dropdown to switch which chapter's thread is showing.
 */
export default function SeriesCommentsSection({ workId, chapters }: { workId: string; chapters: ChapterCommentTarget[] }) {
  const [mode, setMode] = useState<"series" | "chapter">("series");
  const [chapterIndex, setChapterIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const chapter = chapters[chapterIndex];

  return (
    <div>
      <div className="mb-4 flex gap-1 rounded-full border border-muted2 bg-bg3 p-1">
        <button
          type="button"
          onClick={() => setMode("series")}
          className={`min-h-[40px] flex-1 rounded-full px-3.5 font-syne text-xs font-semibold ${mode === "series" ? "bg-clay text-ivory" : "text-muted"}`}
        >
          Series Comments
        </button>
        <button
          type="button"
          onClick={() => setMode("chapter")}
          disabled={chapters.length === 0}
          className={`min-h-[40px] flex-1 rounded-full px-3.5 font-syne text-xs font-semibold disabled:opacity-40 ${mode === "chapter" ? "bg-clay text-ivory" : "text-muted"}`}
        >
          Chapter Comments
        </button>
      </div>

      {mode === "series" ? (
        <CommentSection mangaId={workId} />
      ) : (
        <div>
          <select
            value={chapterIndex}
            onChange={(e) => {
              setChapterIndex(Number(e.target.value));
              setRevealed(false);
            }}
            className="input-base mb-3 w-auto"
          >
            {chapters.map((c, i) => (
              <option key={c.id} value={i}>
                {c.label}
              </option>
            ))}
          </select>

          {!revealed ? (
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-clay/50 bg-clay/5 px-4 py-6 font-noto text-sm font-semibold text-clay2 hover:bg-clay/10"
            >
              <ChevronDown className="h-4 w-4" />
              Show {chapter?.label} comments (may contain spoilers)
            </button>
          ) : (
            chapter && <CommentSection mangaId={workId} chapterId={chapter.id} chapterLabel={chapter.label} />
          )}
        </div>
      )}
    </div>
  );
}

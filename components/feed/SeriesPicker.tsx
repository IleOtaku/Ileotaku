"use client";

import { useEffect, useState } from "react";
import { ListVideo } from "lucide-react";
import { listMySeries } from "@/lib/seriesClient";
import { SERIES_TITLE_MAX, type ShortSeries } from "@/lib/shortSeries";

/** "" = not part of a series, "new" = start one with `newTitle`, otherwise an existing series id. */
export interface SeriesChoice {
  seriesId: string;
  newTitle: string;
}

export const NO_SERIES: SeriesChoice = { seriesId: "", newTitle: "" };

/**
 * Composer control for video posts: add this video as the next part of one of the creator's
 * series, or start a new series with it as Part 1. Anyone can make a series (no follower bar,
 * unlike TikTok playlists).
 */
export default function SeriesPicker({
  uid,
  value,
  onChange,
}: {
  uid: string;
  value: SeriesChoice;
  onChange: (next: SeriesChoice) => void;
}) {
  const [series, setSeries] = useState<ShortSeries[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listMySeries(uid)
      .then((list) => { if (!cancelled) setSeries(list); })
      .catch(() => { if (!cancelled) { setSeries([]); setFailed(true); } });
    return () => { cancelled = true; };
  }, [uid]);

  const selected = series?.find((s) => s.id === value.seriesId);

  return (
    <div className="mt-3 rounded-xl border border-bg4 bg-bg3/60 px-3 py-2.5">
      <label className="flex items-center gap-1.5 font-noto text-xs font-semibold text-text" htmlFor="composer-series">
        <ListVideo className="h-3.5 w-3.5 text-gold" /> Part of a series
      </label>
      <select
        id="composer-series"
        value={value.seriesId}
        onChange={(e) => onChange({ seriesId: e.target.value, newTitle: value.newTitle })}
        disabled={series === null}
        className="mt-2 w-full rounded-lg border border-bg4 bg-bg2 px-2.5 py-2 font-noto text-xs text-text"
      >
        <option value="">{series === null ? "Loading your series…" : "Not part of a series"}</option>
        {(series ?? []).map((s) => (
          <option key={s.id} value={s.id} disabled={s.complete}>
            {s.title} · next is Part {s.partCount + 1}{s.complete ? " (marked complete)" : ""}
          </option>
        ))}
        <option value="new">+ Start a new series</option>
      </select>
      {value.seriesId === "new" && (
        <input
          value={value.newTitle}
          onChange={(e) => onChange({ seriesId: "new", newTitle: e.target.value.slice(0, SERIES_TITLE_MAX) })}
          placeholder="Series name, e.g. Neon Ronin"
          maxLength={SERIES_TITLE_MAX}
          className="mt-2 w-full rounded-lg border border-bg4 bg-bg2 px-2.5 py-2 font-noto text-xs text-text placeholder:text-muted"
        />
      )}
      <p className="mt-1.5 font-noto text-[11px] text-muted">
        {value.seriesId === "new"
          ? "This video becomes Part 1. Viewers can follow the series and get told when you post the next part."
          : selected
            ? `Posts as Part ${selected.partCount + 1} of “${selected.title}”. Followers of the series get a notification.`
            : failed
              ? "Couldn't load your series right now. You can still post and add it to a series later."
              : "Group episodes so viewers can binge them in order and pick up where they left off."}
      </p>
    </div>
  );
}

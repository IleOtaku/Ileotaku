"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { CheckCircle2, ListVideo, RotateCcw } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { listMySeries, updateMySeries } from "@/lib/seriesClient";
import { seriesPlayerHref, type ShortSeries } from "@/lib/shortSeries";

/**
 * A creator's short-video series on their profile, so viewers can binge a whole run from the
 * person who made it. The owner also gets a "Mark complete" / "Reopen" switch here.
 */
export default function ProfileSeriesShelf({ uid }: { uid: string }) {
  const { user } = useAuth();
  const [series, setSeries] = useState<ShortSeries[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const isOwner = user?.uid === uid;

  useEffect(() => {
    let cancelled = false;
    listMySeries(uid)
      .then((list) => { if (!cancelled) setSeries(list); })
      .catch(() => { if (!cancelled) setSeries([]); });
    return () => { cancelled = true; };
  }, [uid, user?.uid]);

  const visible = series.filter((s) => s.partCount > 0);
  if (!visible.length) return null;

  async function toggleComplete(s: ShortSeries) {
    setBusy(s.id);
    try {
      const updated = await updateMySeries(s.id, { complete: !s.complete });
      setSeries((list) => list.map((x) => (x.id === updated.id ? updated : x)));
      toast.success(updated.complete ? "Marked complete" : "Reopened for new parts");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't update the series.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2 font-syne text-sm font-bold text-text">
        <ListVideo className="h-4 w-4 text-gold" /> Series
      </h2>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {visible.map((s) => (
          <div key={s.id} className="w-32 shrink-0">
            <Link href={seriesPlayerHref(s.id, 1)} className="group block">
              <span className="relative block aspect-[9/16] overflow-hidden rounded-xl bg-bg3">
                {s.coverUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={s.coverUrl} alt="" className="h-full w-full object-cover transition-transform group-hover:scale-105" loading="lazy" />
                )}
                <span className="absolute left-1.5 top-1.5 rounded-full bg-black/70 px-1.5 py-0.5 font-noto text-[10px] font-semibold text-white">
                  {s.partCount} {s.partCount === 1 ? "part" : "parts"}
                </span>
                {s.complete && (
                  <span className="absolute right-1.5 top-1.5 rounded-full bg-gold px-1.5 py-0.5 font-noto text-[9px] font-bold uppercase text-black">Complete</span>
                )}
              </span>
              <span className="mt-1.5 line-clamp-2 block font-noto text-xs font-semibold text-text group-hover:text-gold">{s.title}</span>
            </Link>
            {isOwner && (
              <button
                type="button"
                disabled={busy === s.id}
                onClick={() => toggleComplete(s)}
                className="mt-1 flex items-center gap-1 font-noto text-[11px] text-muted hover:text-text disabled:opacity-50"
              >
                {s.complete ? <RotateCcw className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
                {s.complete ? "Reopen" : "Mark complete"}
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

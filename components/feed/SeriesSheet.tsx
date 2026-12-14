"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellRing, Check, CheckCircle2, ListVideo, Loader2, Lock, Play, Sparkles } from "lucide-react";
import { coinsLabel } from "@/lib/paidMedia";
import { PartPriceButton } from "./PaidParts";
import toast from "react-hot-toast";
import { Modal } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { followSeries, getSeriesDetail, type SeriesDetail } from "@/lib/seriesClient";
import { NEW_PART_DAYS, partLabel, seriesPlayerHref } from "@/lib/shortSeries";

function formatDuration(seconds: number | null): string {
  if (!seconds || seconds < 1) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Everything about one series in a sheet: parts in order with what you've
 * watched, resume, play from the start, and follow for new parts.
 * `currentPart` highlights the part you opened it from.
 */
export default function SeriesSheet({ seriesId, open, onClose, currentPart }: {
  seriesId: string; open: boolean; onClose: () => void; currentPart?: number | null;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const [detail, setDetail] = useState<SeriesDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openedAt, setOpenedAt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    getSeriesDetail(seriesId, { fresh: true })
      .then((d) => { if (!alive) return; setDetail(d); setFollowing(d.viewer.following); setError(null); setOpenedAt(Date.now()); })
      .catch((e: unknown) => { if (alive) setError(e instanceof Error ? e.message : "Couldn't load this series."); });
    return () => { alive = false; };
  }, [open, seriesId, user?.uid]);

  async function toggleFollow() {
    if (!user) { toast.error("Sign in to follow series."); return; }
    setBusy(true);
    try {
      const next = await followSeries(seriesId, !following);
      setFollowing(next);
      toast.success(next ? "Following. We'll tell you when a new part drops." : "Unfollowed.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't update. Try again.");
    } finally { setBusy(false); }
  }

  async function reload() {
    const d = await getSeriesDetail(seriesId, { fresh: true }).catch(() => null);
    if (d) setDetail(d);
  }

  function play(part: number) {
    onClose();
    router.push(seriesPlayerHref(seriesId, part));
  }

  const series = detail?.series;
  const watched = new Set(detail?.viewer.watched ?? []);
  const furthest = watched.size ? Math.max(...watched) : 0;
  const resume = detail?.viewer.resumePart ?? 1;
  const started = watched.size > 0;
  const isOwner = !!user && series?.ownerUid === user.uid;
  const newCutoff = openedAt - NEW_PART_DAYS * 86_400_000;

  return (
    <Modal open={open} onClose={onClose} title="Series" widthClass="sm:max-w-lg" zIndex={140}>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-5 pt-4 sm:px-6">
        {!detail && !error && <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted" /></div>}
        {error && <p className="py-8 text-center font-noto text-sm text-muted">{error}</p>}
        {series && detail && (
          <>
            <div className="flex gap-3">
              <div className="h-24 w-[4.5rem] shrink-0 overflow-hidden rounded-xl bg-bg3">
                {series.coverUrl
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={series.coverUrl} alt="" className="h-full w-full object-cover" />
                  : <div className="flex h-full w-full items-center justify-center"><ListVideo className="h-6 w-6 text-muted" /></div>}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-syne text-lg font-bold leading-tight text-text">{series.title}</h3>
                <p className="mt-0.5 font-noto text-xs text-muted">
                  {series.ownerName} · {detail.parts.length} {detail.parts.length === 1 ? "part" : "parts"}
                  {series.followerCount > 0 ? ` · ${series.followerCount} following` : ""}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {series.complete
                    ? <span className="inline-flex items-center gap-1 rounded-full bg-green/15 px-2 py-0.5 font-noto text-[11px] font-semibold text-green2"><CheckCircle2 className="h-3 w-3" /> Complete</span>
                    : <span className="rounded-full bg-clay/15 px-2 py-0.5 font-noto text-[11px] font-semibold text-clay2">Ongoing</span>}
                  {series.aiGenerated && <span className="rounded-full bg-white/10 px-2 py-0.5 font-noto text-[11px] text-white/80">AI-generated</span>}
                </div>
              </div>
            </div>
            {series.description && <p className="mt-3 font-noto text-sm leading-relaxed text-muted">{series.description}</p>}

            <div className="mt-4 flex gap-2">
              {detail.parts.length > 0 && (
                <button type="button" onClick={() => play(started ? resume : 1)} className="btn-primary inline-flex flex-1 items-center justify-center gap-2 py-2.5">
                  <Play className="h-4 w-4 fill-current" /> {started ? `Continue · Part ${resume}` : "Watch from Part 1"}
                </button>
              )}
              {!isOwner && (
                <button type="button" disabled={busy} onClick={toggleFollow}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-4 py-2.5 font-noto text-sm font-semibold transition ${following ? "border-gold/40 bg-gold/10 text-gold" : "border-white/15 text-text hover:border-white/30"}`}>
                  {following ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />} {following ? "Following" : "Follow"}
                </button>
              )}
            </div>
            {started && resume !== 1 && (
              <button type="button" onClick={() => play(1)} className="mt-2 self-start font-noto text-xs text-muted underline decoration-dotted hover:text-text">
                Start again from Part 1
              </button>
            )}

            <ol className="mt-4 flex flex-col gap-1.5">
              {detail.parts.map((p) => {
                const isWatched = watched.has(p.part);
                const isNew = !isWatched && p.part > furthest && started && new Date(p.createdAt).getTime() > newCutoff;
                const isCurrent = currentPart === p.part;
                return (
                  <li key={p.postId}>
                    <button type="button" onClick={() => play(p.part)}
                      className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-white/5 ${isCurrent ? "bg-white/[0.07] ring-1 ring-gold/40" : ""}`}>
                      <div className="relative h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-bg3">
                        {p.posterUrl
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={p.posterUrl} alt="" loading="lazy" className={`h-full w-full object-cover ${isWatched ? "opacity-60" : ""}`} />
                          : <div className="flex h-full w-full items-center justify-center"><Play className="h-4 w-4 text-muted" /></div>}
                        {formatDuration(p.duration) && <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 font-noto text-[9px] text-white">{formatDuration(p.duration)}</span>}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 font-syne text-sm font-bold text-text">
                          {partLabel(p.part)}
                          {isCurrent && <span className="font-noto text-[10px] font-normal text-gold">Watching</span>}
                          {isNew && <span className="inline-flex items-center gap-0.5 rounded-full bg-clay px-1.5 py-px font-noto text-[10px] font-semibold text-white"><Sparkles className="h-2.5 w-2.5" /> New</span>}
                        </p>
                        {p.caption && <p className="line-clamp-2 font-noto text-xs text-muted">{p.caption}</p>}
                      </div>
                      {p.paidAccess === "locked" && <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-gold/15 px-1.5 py-0.5 font-noto text-[10px] font-semibold text-gold"><Lock className="h-3 w-3" /> {coinsLabel(p.paidPrice ?? 0)}</span>}
                      {isWatched && <Check className="h-4 w-4 shrink-0 text-green2" aria-label="Watched" />}
                    </button>
                    {isOwner && (
                      <div className="flex justify-end px-2 pb-1">
                        <PartPriceButton seriesId={seriesId} postId={p.postId} part={p.part} price={p.paidPrice ?? 0} paidMedia={p.paidPrice !== undefined} onSaved={() => void reload()} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            {detail.parts.length === 0 && <p className="py-6 text-center font-noto text-sm text-muted">No parts yet.</p>}
          </>
        )}
      </div>
    </Modal>
  );
}

/** The "Series · Part N" pill on a feed video. Tapping it opens the series sheet. */
export function SeriesPill({ seriesId, seriesTitle, part, partCount, className = "" }: {
  seriesId: string; seriesTitle?: string; part?: number; partCount?: number; className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-series-pill
        className={`inline-flex max-w-full items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 font-noto text-[12px] font-semibold text-white backdrop-blur transition hover:bg-black/70 ${className}`}>
        <ListVideo className="h-3.5 w-3.5 shrink-0 text-gold" />
        <span className="truncate">{seriesTitle || "Series"}</span>
        {part ? <span className="shrink-0 text-white/75">· {partLabel(part, partCount)}</span> : null}
        <span aria-hidden className="shrink-0 text-white/60">›</span>
      </button>
      {open && <SeriesSheet seriesId={seriesId} open={open} onClose={() => setOpen(false)} currentPart={part} />}
    </>
  );
}

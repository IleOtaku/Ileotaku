"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { authenticatedJson } from "@/lib/apiClient";
import { MATURITY_LABEL, MATURITY_LEVELS, REPORT_HOLD_THRESHOLD, type Maturity } from "@/lib/contentRatings";
import type { QueueItem } from "@/lib/server/contentModeration";

type Counts = { needsRating: number; reported: number; held: number };
type Decision = { id: string; postId: string; action: string; adminName?: string; note?: string; createdAt: string; after?: { maturity?: string; removed?: boolean } };

const REASON_LABEL: Record<string, string> = {
  wrong_rating: "Should be 18+",
  inappropriate: "Inappropriate",
  underage: "Underage content",
  spam: "Spam",
  harassment: "Harassment",
  copyright: "Copyright",
  other: "Other",
};

const ACTION_LABEL: Record<string, string> = {
  approve: "Rating confirmed",
  rerate: "Re-rated",
  remove: "Removed",
  restore: "Restored",
  dismiss: "Reports dismissed",
};

/**
 * Content ratings moderation (lib/server/contentModeration.ts): rated posts waiting for review and
 * posts people reported. Every decision closes the post's open reports and is logged.
 */
export default function AdminModerationTab() {
  const [view, setView] = useState<"queue" | "history">("queue");
  const [items, setItems] = useState<QueueItem[] | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [decisions, setDecisions] = useState<Decision[] | null>(null);
  const [busy, setBusy] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [ratings, setRatings] = useState<Record<string, Maturity>>({});

  const load = useCallback(async () => {
    try {
      if (view === "history") {
        const res = await authenticatedJson<{ decisions: Decision[] }>("/api/admin/moderation?view=history");
        setDecisions(res.decisions);
      } else {
        const res = await authenticatedJson<{ items: QueueItem[]; counts: Counts }>("/api/admin/moderation");
        setItems(res.items);
        setCounts(res.counts);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't load the queue.");
    }
  }, [view]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(item: QueueItem, action: "approve" | "rerate" | "remove" | "restore" | "dismiss") {
    const note = (notes[item.postId] ?? "").trim();
    if (action === "remove" && note.length < 3) {
      toast.error("Write why it's being removed. The creator sees this.");
      return;
    }
    const maturity = ratings[item.postId] ?? item.post?.maturity ?? "general";
    setBusy(item.postId + action);
    try {
      await authenticatedJson("/api/admin/moderation", { postId: item.postId, action, maturity, note });
      toast.success(ACTION_LABEL[action] ?? "Done");
      setItems((prev) => prev?.filter((i) => i.postId !== item.postId) ?? prev);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That didn't work.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-5" data-testid="moderation-tab">
      <section className="rounded-2xl border border-gold/20 bg-bg2 p-5">
        <h2 className="font-cinzel text-xl text-text">Content moderation</h2>
        <p className="mt-2 font-noto text-sm text-muted">
          Posts rated Mature or Explicit, and posts people reported. Explicit posts stay hidden until you approve them. Posts reported by {REPORT_HOLD_THRESHOLD}+ people are held out of For You until someone decides. Nothing here is automated.
        </p>
        {counts && (
          <div className="mt-4 grid grid-cols-3 gap-3">
            {[
              { label: "Held by reports", value: counts.held },
              { label: "Ratings to review", value: counts.needsRating },
              { label: "Reported posts", value: counts.reported },
            ].map((t) => (
              <div key={t.label} className="rounded-xl border border-bg4 bg-bg3 p-3">
                <p className="font-syne text-2xl font-bold text-text">{t.value}</p>
                <p className="font-noto text-xs text-muted">{t.label}</p>
              </div>
            ))}
          </div>
        )}
        <div className="mt-4 flex gap-2">
          {(["queue", "history"] as const).map((v) => (
            <button key={v} type="button" onClick={() => { setView(v); if (v === "history") setDecisions(null); else setItems(null); }}
              className={`rounded-full px-3 py-1.5 font-syne text-xs font-semibold ${view === v ? "bg-clay text-white" : "bg-bg3 text-muted"}`}>
              {v === "queue" ? "Queue" : "Recent decisions"}
            </button>
          ))}
          <button type="button" onClick={() => void load()} className="btn-ghost ml-auto text-xs">Refresh</button>
        </div>
      </section>

      {view === "history" ? (
        decisions === null ? <p className="font-noto text-sm text-muted">Loading…</p>
        : decisions.length === 0 ? <p className="font-noto text-sm text-muted">No decisions yet.</p>
        : (
          <ul className="divide-y divide-bg4 rounded-2xl border border-bg4 bg-bg2">
            {decisions.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 px-4 py-3 font-noto text-sm">
                <span className="font-semibold text-text">{ACTION_LABEL[d.action] ?? d.action}</span>
                {d.action === "rerate" && d.after?.maturity && <span className="text-muted">→ {MATURITY_LABEL[d.after.maturity as Maturity] ?? d.after.maturity}</span>}
                <Link href={`/feed/${d.postId}`} className="text-clay2 underline">post</Link>
                <span className="text-muted">by {d.adminName ?? "a moderator"}</span>
                {d.note && <span className="text-muted">· “{d.note}”</span>}
                <span className="ml-auto text-xs text-muted">{new Date(d.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )
      ) : items === null ? (
        <p className="font-noto text-sm text-muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="rounded-2xl border border-bg4 bg-bg2 p-6 text-center font-noto text-sm text-muted">Nothing waiting. 🎉</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => {
            const p = item.post;
            const chosen = ratings[item.postId] ?? p?.maturity ?? "general";
            return (
              <li key={item.postId} className="rounded-2xl border border-bg4 bg-bg2 p-4" data-testid="moderation-item">
                <div className="flex flex-wrap items-center gap-2">
                  {item.held && <span className="rounded-full bg-red-500/20 px-2 py-0.5 font-syne text-[11px] font-semibold text-red-300">Held by reports</span>}
                  {item.needsRating && p && <span className="rounded-full bg-gold/20 px-2 py-0.5 font-syne text-[11px] font-semibold text-gold">{MATURITY_LABEL[p.maturity]} · needs review</span>}
                  {p?.removedAt && <span className="rounded-full bg-bg4 px-2 py-0.5 font-syne text-[11px] font-semibold text-muted">Removed</span>}
                  {p?.aiGenerated && <span className="rounded-full bg-bg4 px-2 py-0.5 font-syne text-[11px] font-semibold text-muted">AI</span>}
                  {item.reports.reporters > 0 && (
                    <span className="font-noto text-xs text-muted">
                      {item.reports.reporters} {item.reports.reporters === 1 ? "person" : "people"} reported:{" "}
                      {Object.entries(item.reports.reasons).map(([r, n]) => `${REASON_LABEL[r] ?? r} ×${n}`).join(", ")}
                    </span>
                  )}
                </div>

                {p ? (
                  <div className="mt-3 flex gap-4">
                    <div className="h-40 w-28 shrink-0 overflow-hidden rounded-lg bg-bg3">
                      {p.videoUrl ? (
                        // eslint-disable-next-line jsx-a11y/media-has-caption
                        <video src={p.videoUrl} poster={p.thumbnail ?? undefined} controls muted playsInline preload="none" className="h-full w-full object-cover" />
                      ) : p.thumbnail ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.thumbnail} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <p className="p-2 font-noto text-[11px] text-muted">Text post</p>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-syne text-sm font-semibold text-text">{p.displayName || p.uid}</p>
                      <p className="mt-1 line-clamp-4 whitespace-pre-wrap font-noto text-sm text-muted">{p.content || "(no caption)"}</p>
                      {p.attachments.length > 1 && <p className="mt-1 font-noto text-xs text-muted">{p.attachments.length} photos</p>}
                      {item.reports.details.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {item.reports.details.map((d, i) => <li key={i} className="font-noto text-xs italic text-muted">“{d}”</li>)}
                        </ul>
                      )}
                      <Link href={`/feed/${p.id}`} target="_blank" className="mt-2 inline-block font-noto text-xs text-clay2 underline">Open post</Link>
                    </div>
                  </div>
                ) : (
                  <p className="mt-3 font-noto text-sm text-muted">The post was deleted by its author. Close the reports.</p>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {p && !p.removedAt && (
                    <>
                      <select
                        aria-label="Rating"
                        value={chosen}
                        onChange={(e) => setRatings((r) => ({ ...r, [item.postId]: e.target.value as Maturity }))}
                        className="input-base w-auto py-1.5 text-xs"
                      >
                        {MATURITY_LEVELS.map((m) => <option key={m} value={m}>{MATURITY_LABEL[m]}</option>)}
                      </select>
                      {chosen === p.maturity ? (
                        <button type="button" className="btn-primary text-xs" disabled={!!busy} onClick={() => void act(item, "approve")}>
                          Confirm {MATURITY_LABEL[p.maturity]}
                        </button>
                      ) : (
                        <button type="button" className="btn-primary text-xs" disabled={!!busy} onClick={() => void act(item, "rerate")}>
                          Re-rate as {MATURITY_LABEL[chosen]}
                        </button>
                      )}
                    </>
                  )}
                  <input
                    value={notes[item.postId] ?? ""}
                    onChange={(e) => setNotes((n) => ({ ...n, [item.postId]: e.target.value }))}
                    placeholder="Note to the creator (required to remove)"
                    className="input-base min-w-[200px] flex-1 py-1.5 text-xs"
                  />
                  {p && !p.removedAt && (
                    <button type="button" className="rounded-full bg-red-500/20 px-3 py-1.5 font-syne text-xs font-semibold text-red-300" disabled={!!busy} onClick={() => void act(item, "remove")}>
                      Remove post
                    </button>
                  )}
                  {p?.removedAt && (
                    <button type="button" className="btn-ghost text-xs" disabled={!!busy} onClick={() => void act(item, "restore")}>Restore</button>
                  )}
                  {item.reports.total > 0 && (
                    <button type="button" className="btn-ghost text-xs" disabled={!!busy} onClick={() => void act(item, "dismiss")}>
                      Dismiss reports
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

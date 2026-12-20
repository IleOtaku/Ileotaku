"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, Megaphone } from "lucide-react";
import { endAnnouncement, getAnnouncements, sendAnnouncement } from "@/lib/admin";
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TARGETS, ANNOUNCEMENT_TITLE_MAX, LIVE_DAYS_DEFAULT, LIVE_DAYS_MAX, safeAnnouncementLink } from "@/lib/announcements";
import { Skeleton } from "@/components/ui";
import { formatTime } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import type { Announcement, AnnouncementTarget } from "@/types";
import AdminPopupGiftSection from "./AdminPopupGiftSection";
import AdminDailyBroadcast from "./AdminDailyBroadcast";

const TARGET_OPTIONS = ANNOUNCEMENT_TARGETS;

/** Compose + send platform-wide announcements (server-side, app/api/admin/announcements): in-app
 * notifications, device push, a home banner and a critical modal, with a live preview and a
 * history of past sends where live banners/modals can be ended early. */
export default function AdminAnnouncementsTab() {
  const { profile } = useAuth();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [link, setLink] = useState("");
  const [target, setTarget] = useState<AnnouncementTarget>("everyone");
  const [deliverInApp, setDeliverInApp] = useState(true);
  const [deliverPush, setDeliverPush] = useState(true);
  const [deliverHomeBanner, setDeliverHomeBanner] = useState(false);
  const [deliverCriticalModal, setDeliverCriticalModal] = useState(false);
  const [liveDays, setLiveDays] = useState(LIVE_DAYS_DEFAULT);
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  const [past, setPast] = useState<Announcement[]>([]);
  const [pastLoading, setPastLoading] = useState(true);
  const [nowMs] = useState(() => Date.now());

  useEffect(() => {
    getAnnouncements()
      .then(setPast)
      .catch(() => setPast([]))
      .finally(() => setPastLoading(false));
  }, []);

  const live = deliverHomeBanner || deliverCriticalModal;
  const linkOk = !link.trim() || safeAnnouncementLink(link) !== null;
  const canSend = !!title.trim() && !!body.trim() && linkOk && (deliverInApp || deliverPush || live);

  async function handleSend() {
    if (!canSend || !profile) return;
    if (deliverCriticalModal && !window.confirm("A critical modal interrupts everyone in this audience until they dismiss it. Send it?")) return;
    setSending(true);
    try {
      const result = await sendAnnouncement({
        title: title.trim(), body: body.trim(), target,
        link: link.trim() || null,
        deliverInApp, deliverPush, deliverHomeBanner, deliverCriticalModal,
        liveDays,
      });
      toast.success(`Sent to ${result.recipientCount.toLocaleString()} ${result.recipientCount === 1 ? "person" : "people"}${deliverPush ? ` · ${result.pushSent.toLocaleString()} device pushes` : ""}.`);
      setPast((prev) => [
        {
          id: result.id,
          title: title.trim(),
          body: body.trim(),
          target,
          link: link.trim() || null,
          deliverInApp, deliverPush, deliverHomeBanner, deliverCriticalModal,
          expiresAt: result.expiresAt,
          endedAt: null,
          pushSent: result.pushSent,
          sentBy: profile.uid,
          sentByName: profile.displayName,
          recipientCount: result.recipientCount,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      setTitle("");
      setBody("");
      setLink("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't send this announcement. Please try again.");
    } finally {
      setSending(false);
    }
  }

  async function handleEnd(id: string) {
    setEnding(id);
    try {
      await endAnnouncement(id);
      setPast((prev) => prev.map((a) => (a.id === id ? { ...a, endedAt: new Date().toISOString() } : a)));
      toast.success("Taken down.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't end it.");
    } finally {
      setEnding(null);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="flex min-w-0 flex-col gap-6">
        <AdminDailyBroadcast />
        <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <h3 className="mb-4 font-syne text-sm font-semibold text-text">Compose Announcement</h3>

          <div className="flex flex-col gap-4">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value.slice(0, ANNOUNCEMENT_TITLE_MAX))}
              placeholder="Title"
              className="input-base"
            />
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value.slice(0, ANNOUNCEMENT_BODY_MAX))}
              rows={4}
              placeholder="What's the announcement?"
              className="input-base resize-none"
            />
            <div>
              <input
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="Link inside the app (optional), e.g. /pricing#oba"
                className="input-base w-full"
              />
              {!linkOk && <p className="mt-1 font-noto text-[11px] text-clay2">Use a path inside the app that starts with /.</p>}
            </div>

            <div>
              <p className="mb-2 font-syne text-xs font-semibold text-muted">Target audience</p>
              <div className="flex flex-wrap gap-1.5">
                {TARGET_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setTarget(opt.value)}
                    className={`rounded-full border px-3 py-1.5 font-noto text-xs transition-colors ${
                      target === opt.value ? "border-clay bg-clay text-ivory" : "border-muted2 text-muted hover:text-text"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 font-syne text-xs font-semibold text-muted">Delivery</p>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 font-noto text-xs text-text">
                  <input type="checkbox" checked={deliverInApp} onChange={(e) => setDeliverInApp(e.target.checked)} className="h-3.5 w-3.5 accent-clay" />
                  In-app notification
                </label>
                <label className="flex items-center gap-2 font-noto text-xs text-text">
                  <input type="checkbox" checked={deliverPush} onChange={(e) => setDeliverPush(e.target.checked)} className="h-3.5 w-3.5 accent-clay" />
                  Device push
                </label>
                <label className="flex items-center gap-2 font-noto text-xs text-text">
                  <input type="checkbox" checked={deliverHomeBanner} onChange={(e) => setDeliverHomeBanner(e.target.checked)} className="h-3.5 w-3.5 accent-clay" />
                  Home banner
                </label>
                <label className="flex items-center gap-2 font-noto text-xs text-text">
                  <input type="checkbox" checked={deliverCriticalModal} onChange={(e) => setDeliverCriticalModal(e.target.checked)} className="h-3.5 w-3.5 accent-clay" />
                  Critical modal
                </label>
              </div>
              {live && (
                <label className="mt-3 flex items-center gap-2 font-noto text-xs text-muted">
                  Show the {deliverHomeBanner && deliverCriticalModal ? "banner and modal" : deliverHomeBanner ? "banner" : "modal"} for
                  <select value={liveDays} onChange={(e) => setLiveDays(Number(e.target.value))} className="input-base w-auto py-1 text-xs">
                    {[1, 3, 7, 14, LIVE_DAYS_MAX].map((d) => <option key={d} value={d}>{d} day{d === 1 ? "" : "s"}</option>)}
                  </select>
                </label>
              )}
            </div>

            <button
              type="button"
              onClick={handleSend}
              disabled={sending || !canSend}
              className="btn-primary flex items-center justify-center gap-2 text-sm disabled:opacity-50"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Megaphone className="h-4 w-4" />}
              {sending ? "Sending..." : "Send Announcement"}
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
          <h3 className="mb-3 font-syne text-sm font-semibold text-text">Past Announcements</h3>
          {pastLoading ? (
            <Skeleton className="h-24 w-full rounded-xl" />
          ) : past.length === 0 ? (
            <p className="font-noto text-xs text-muted">Nothing sent yet.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {past.map((a) => (
                <div key={a.id} className="rounded-xl border border-bg4 bg-bg3 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-syne text-sm font-semibold text-text">{a.title}</p>
                    <span className="shrink-0 font-noto text-[10px] text-muted">{formatTime(a.createdAt)}</span>
                  </div>
                  <p className="mt-1 font-noto text-xs text-muted">{a.body}</p>
                  <p className="mt-2 font-noto text-[11px] text-muted">
                    {TARGET_OPTIONS.find((t) => t.value === a.target)?.label ?? a.target} · {a.recipientCount.toLocaleString()} recipients
                    {typeof a.pushSent === "number" && a.deliverPush ? ` · ${a.pushSent.toLocaleString()} pushed` : ""}
                    {a.deliverHomeBanner ? " · banner" : ""}{a.deliverCriticalModal ? " · modal" : ""}
                  </p>
                  {a.expiresAt && !a.endedAt && Date.parse(a.expiresAt) > nowMs && (
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="rounded-full bg-green/15 px-2 py-0.5 font-syne text-[10px] font-bold text-green2">LIVE until {formatTime(a.expiresAt)}</span>
                      <button type="button" onClick={() => handleEnd(a.id)} disabled={ending === a.id} className="font-syne text-[11px] font-semibold text-clay2 hover:underline">
                        {ending === a.id ? "Ending..." : "End now"}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div>
        <p className="mb-2 font-syne text-xs font-semibold uppercase tracking-wide text-muted">Preview</p>
        <div className="glass rounded-2xl p-4">
          <div className="flex items-start gap-2">
            <span className="text-lg">📢</span>
            <div className="min-w-0">
              <p className="font-syne text-sm font-semibold text-text">{title || "Announcement title"}</p>
              <p className="mt-1 font-noto text-xs text-muted">{body || "Announcement body will appear here."}</p>
            </div>
          </div>
        </div>
      </div>

      <AdminPopupGiftSection />
    </div>
  );
}

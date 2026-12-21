"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import { Calendar, Clock, Eye, FileText, Lock, Mic, Smartphone } from "lucide-react";
import { recordMessageView, isMessageViewable } from "@/lib/dms";
import { openPrivateDM, openPrivateText } from "@/lib/privateDMMedia";
import type { DMMessage } from "@/types";
import DMMediaContent, { type DMMediaContentProps } from "./DMMediaContent";
import { useCaptureGuard } from "@/lib/captureGuard";

function lockedLabel(settings: NonNullable<DMMessage["viewSettings"]>): string {
  switch (settings.mode) {
    case "view_once":
      return "View once";
    case "timed":
      if (settings.firstOpenedAt) return "Opened — tap to view";
      return `Opens for ${settings.deleteAfterMinutes && settings.deleteAfterMinutes % 60 === 0 ? `${settings.deleteAfterMinutes / 60}h` : `${settings.deleteAfterMinutes}min`}`;
    case "multi_view": {
      const left = Math.max(0, (settings.maxViews ?? 1) - (settings.viewCount ?? 0));
      return `${left} view${left === 1 ? "" : "s"} left`;
    }
    case "daily":
      return "Viewable once a day";
    default:
      return "View-controlled";
  }
}

function CountdownBadge({ expiresAt }: { expiresAt: string }) {
  const [remaining, setRemaining] = useState(() => Math.max(0, Date.parse(expiresAt) - Date.now()));
  useEffect(() => {
    const t = setInterval(() => setRemaining(Math.max(0, Date.parse(expiresAt) - Date.now())), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  const totalSeconds = Math.ceil(remaining / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return (
    <span className="absolute right-2 top-2 rounded-full bg-black/70 px-2 py-0.5 font-noto text-[10px] font-semibold text-ivory">
      Disappears in {m}:{String(s).padStart(2, "0")}
    </span>
  );
}

/** The website can't stop screenshots, so someone receiving a view-once message is sent to the
 * app. On Android the button opens this chat in the app, or the download if it isn't installed. */
const noSubscription = () => () => {};

function OpenInAppCard({ conversationId }: { conversationId: string }) {
  // false while server-rendering, the real answer in the browser: no hydration mismatch.
  const android = useSyncExternalStore(noSubscription, () => /Android/i.test(navigator.userAgent), () => false);
  const intent = android
    ? `intent://chat/${encodeURIComponent(conversationId)}#Intent;scheme=ileotaku;package=com.ileotaku.mobile;S.browser_fallback_url=${encodeURIComponent(`${window.location.origin}/api/app/download`)};end`
    : null;
  return (
    <div data-ileotaku-private-media className="relative mb-1 flex w-56 flex-col items-center justify-center gap-2 overflow-hidden rounded-xl bg-black/40 px-4 py-5 text-center text-ivory">
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#38231c] via-black to-[#12110f]" />
      <Smartphone className="relative h-6 w-6" />
      <span className="relative font-noto text-xs font-semibold">View once · Open this in the app</span>
      <span className="relative font-noto text-[11px] leading-snug text-ivory/70">For privacy, view-once messages only open in the IleOtaku app.</span>
      <a href={intent ?? "/api/app/download"} className="btn-primary relative mt-1 px-3 py-1.5 text-xs">
        {intent ? "Open in the app" : "Get the Android app"}
      </a>
    </div>
  );
}

/**
 * Beta feedback: "WHERE'S THE VIEW ONCE INTEGRATION? FOR IMAGES, VIDEOS, TEXTS THAT WAS
 * REQUESTED!?" Wraps DMMediaContent for any message carrying `viewSettings`: shows a blurred,
 * locked card (never the real content) until tapped, at which point it calls recordMessageView
 * and reveals it — staying revealed for as long as this component instance stays mounted, i.e.
 * for as long as this chat stays open, however long that is. The message itself isn't actually
 * marked expired until the viewer leaves (see recordMessageView/markViewOnceExpired in lib/dms.ts),
 * so re-checking isMessageViewable on every fresh mount (a genuinely already-spent message, from a
 * PRIOR visit) still correctly shows "This message has expired" instead. The sender always sees
 * their own content unlocked; the gate is for recipients only.
 */
export default function ViewControlledMedia({
  message: m,
  isOwn,
  accentColor,
  conversationId,
  viewerUid,
  onForward,
  onRevealed,
}: DMMediaContentProps & { conversationId: string; viewerUid: string; onRevealed?: (messageId: string) => void }) {
  const [revealed, setRevealed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [privateUrls, setPrivateUrls] = useState<string[] | null>(null);
  const [privateWords, setPrivateWords] = useState<string | null>(null);
  const settings = m.viewSettings;
  const isViewOnce = settings?.mode === "view_once";
  // Every private message (view once, timed, limited views, daily), not only view once: the
  // content hides whenever a screenshot or recording is likely. Coming back doesn't re-open it.
  const tabHidden = useCaptureGuard(revealed && !!settings);

  async function revealMedia() {
    if (opening || revealed || !settings) return;
    setOpening(true);
    try {
      if (m.privateText) {
        const result = await openPrivateText(conversationId, m.id);
        setPrivateWords(result.text);
      } else if (m.privateMedia?.length) {
        const result = await openPrivateDM(conversationId, m.id);
        if (!result.urls?.length) throw new Error("No private media returned.");
        setPrivateUrls(result.urls);
      } else {
        // Legacy messages remain readable without exposing existing URLs
        // to unauthenticated users; old public Cloudinary uploads cannot be
        // converted to authenticated assets just by changing their UI.
        await recordMessageView(conversationId, m.id, viewerUid, m);
      }
      setRevealed(true);
      if (!isOwn) onRevealed?.(m.id);
    } catch {
      toast.error("Could not record this view. Please retry.");
    } finally { setOpening(false); }
  }

  if (!settings) return <DMMediaContent message={m} isOwn={isOwn} accentColor={accentColor} onForward={onForward} />;
  if (isOwn && !m.privateMedia?.length && !m.privateText) return <DMMediaContent message={m} isOwn={isOwn} accentColor={accentColor} allowDownload={false} />;

  const viewable = revealed || isMessageViewable(m, viewerUid);
  if (!viewable) {
    return <p className="mb-1 font-noto text-sm italic text-muted">This message has expired</p>;
  }

  if (!revealed && isViewOnce && !isOwn) return <OpenInAppCard conversationId={conversationId} />;

  if (!revealed) {
    const Icon = m.mediaType === "voice" ? Mic : m.mediaType === "file" ? FileText : settings.mode === "timed" ? Clock : settings.mode === "daily" ? Calendar : Eye;
    return (
      <button
        type="button"
        onClick={() => void revealMedia()}
        disabled={opening}
        data-ileotaku-private-media
        className="relative mb-1 flex h-40 w-56 flex-col items-center justify-center gap-2 overflow-hidden rounded-xl bg-black/40 text-ivory"
      >
        {/* The locked placeholder must not load the private media itself. */}
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#38231c] via-black to-[#12110f]" />
        <Lock className="relative h-6 w-6" />
        <span className="relative flex items-center gap-1.5 font-noto text-xs font-semibold">
          <Icon className="h-3.5 w-3.5" /> {opening ? "Opening…" : isOwn ? (m.privateText ? "View your private message" : "View your private upload") : m.privateText ? `Message · ${lockedLabel(settings)}` : lockedLabel(settings)}
        </span>
      </button>
    );
  }

  if (tabHidden) {
    return (
      <div data-ileotaku-private-media className="relative mb-1 flex h-40 w-56 flex-col items-center justify-center gap-2 overflow-hidden rounded-xl bg-black/60 text-ivory">
        <Lock className="h-6 w-6" />
        <span className="px-4 text-center font-noto text-xs font-semibold">Private messages hide while the page isn&apos;t in front. Screenshots and recordings aren&apos;t allowed.</span>
      </div>
    );
  }

  if (privateWords !== null) {
    return (
      <div
        data-ileotaku-private-media
        className="relative mb-1 max-w-xs overflow-hidden"
        style={{ userSelect: "none", WebkitUserSelect: "none" }}
        onCopy={e => e.preventDefault()}
        onCut={e => e.preventDefault()}
        onDragStart={e => e.preventDefault()}
        onContextMenu={e => e.preventDefault()}
      >
        <p className="whitespace-pre-wrap break-words font-noto text-sm">{privateWords}</p>
        <span aria-hidden="true" className="pointer-events-none mt-1 block select-none font-noto text-[9px] font-semibold uppercase tracking-widest opacity-40">
          Private · {viewerUid.slice(0, 10)} · no screenshots
        </span>
      </div>
    );
  }

  const display = privateUrls ? { ...m, mediaUrl: privateUrls[0], mediaUrls: m.mediaType === "image" ? privateUrls : undefined } : m;

  return (
    <div
      className="relative overflow-hidden"
      onDragStart={e => e.preventDefault()}
      onCopy={e => e.preventDefault()}
      data-ileotaku-private-media="true"
      style={{ userSelect: "none", WebkitUserSelect: "none" }}
      onContextMenu={(e) => e.preventDefault()}
      data-view-once={isViewOnce ? "true" : undefined}
    >
      <DMMediaContent message={display} isOwn={isOwn} accentColor={accentColor} allowDownload={false} privacyViewerUid={viewerUid} />
      {/* Private view-controlled text/captions must not be rendered by the
          surrounding message bubble before reveal. Image/video captions are
          already rendered inside their media components. */}
      {m.text && m.mediaType !== "image" && m.mediaType !== "video" && (
        <p className="whitespace-pre-wrap break-words font-noto text-sm">{m.text}</p>
      )}
      {(
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 flex select-none flex-col justify-around overflow-hidden text-center font-noto text-[10px] font-semibold tracking-widest text-white/35 [text-shadow:0_1px_3px_rgba(0,0,0,.8)]">
          <span className="-rotate-12">{isViewOnce ? "VIEW ONCE" : "PRIVATE"} · {viewerUid.slice(0, 10)} · ÍLÉOTAKU</span>
          <span className="-rotate-12">PRIVATE · {viewerUid.slice(0, 10)} · NO SAVING</span>
          <span className="-rotate-12">{isViewOnce ? "VIEW ONCE" : "PRIVATE"} · {viewerUid.slice(0, 10)} · ÍLÉOTAKU</span>
        </div>
      )}
      {settings.mode === "timed" && settings.expiresAt && <CountdownBadge expiresAt={settings.expiresAt} />}
    </div>
  );
}

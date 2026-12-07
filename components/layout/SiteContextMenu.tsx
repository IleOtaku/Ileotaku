"use client";

import { useEffect, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import toast from "react-hot-toast";
import {
  ArrowLeft, ArrowRight, ClipboardCopy, Download, ExternalLink, Link2,
  Play, Pause, Printer, RefreshCw, Share2, Image as ImageIcon, Video,
} from "lucide-react";

interface MenuState {
  x: number;
  y: number;
  selection: string;
  editable: HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
  pageUrl: string;
  linkUrl: string | null;
  mediaUrl: string | null;
  mediaType: "image" | "video" | "audio" | null;
  video: HTMLMediaElement | null;
}

function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, window.location.href);
    return ["https:", "http:", "blob:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

export default function SiteContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);

  const onContextMenu = useCallback((event: MouseEvent) => {
    // Feed videos, DMs and protected media provide their own dedicated menus.
    // The global site menu must not open on top of any of them.
    // Do not stop propagation: message bubbles need to open their EXISTING
    // DM-specific context menu in the React bubble handler.
    event.preventDefault();
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-ileotaku-menu], [data-ileotaku-dm-area], [data-ileotaku-private-media], [data-ileotaku-feed-video], [data-ileotaku-video-player]')) {
      setMenu(null);
      return;
    }

    const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
    const image = target.closest("img") as HTMLImageElement | null;
    const media = target.closest("video, audio") as HTMLMediaElement | null;
    const suppressMediaActions = !!target.closest("[data-ileotaku-no-media-menu]");
    const mediaUrl = suppressMediaActions ? null : safeUrl(image?.currentSrc || image?.src || media?.currentSrc || media?.src);
    const linkUrl = safeUrl(anchor?.href);
    const editable = target.closest('input:not([type="hidden"]), textarea, [contenteditable="true"]') as HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
    const passwordField = editable instanceof HTMLInputElement && editable.type === "password";
    const selection = passwordField ? "" :
      editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement
        ? editable.value.slice(editable.selectionStart ?? 0, editable.selectionEnd ?? 0).slice(0, 4000)
        : window.getSelection()?.toString().trim().slice(0, 4000) || "";

    const maxWidth = 262;
    const maxHeight = 490;
    setMenu({
      x: Math.min(event.clientX, Math.max(8, window.innerWidth - maxWidth - 8)),
      y: Math.min(event.clientY, Math.max(8, window.innerHeight - maxHeight - 8)),
      pageUrl: window.location.href,
      selection, editable, linkUrl, mediaUrl,
      mediaType: image ? "image" : media?.tagName.toLowerCase() === "video" ? "video" : media ? "audio" : null,
      video: suppressMediaActions ? null : media,
    });
  }, []);

  useEffect(() => {
    document.addEventListener("contextmenu", onContextMenu, true);
    return () => document.removeEventListener("contextmenu", onContextMenu, true);
  }, [onContextMenu]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest("[data-ileotaku-menu]")) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(label + " copied");
    } catch {
      toast.error("Clipboard access is unavailable. Try Ctrl/⌘ + C.");
    }
  }

  function openLink(url: string) {
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function share() {
    if (!menu) return;
    if (navigator.share) {
      try { await navigator.share({ title: document.title, url: menu.pageUrl }); }
      catch (error) { if ((error as Error)?.name !== "AbortError") toast.error("Sharing unavailable."); }
    } else {
      await copy(menu.pageUrl, "Page link");
    }
  }

  function saveMedia(url: string) {
    // Browser cross-origin download rules still apply. We never bypass access
    // controls or licensed-media restrictions.
    const a = document.createElement("a");
    a.href = url;
    a.download = url.split("/").pop()?.split("?")[0] || "ileotaku-media";
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  if (!menu || typeof document === "undefined") return null;

  type Action = { label: string; icon: typeof Link2; fn: () => void; disabled?: boolean };
  const actions: Action[] = [];
  if (menu.linkUrl) {
    actions.push({ label: "Open link in new tab", icon: ExternalLink, fn: () => openLink(menu.linkUrl!) });
    actions.push({ label: "Copy link address", icon: Link2, fn: () => { void copy(menu.linkUrl!, "Link"); } });
  }
  if (menu.mediaUrl) {
    actions.push({ label: menu.mediaType === "image" ? "Open image" : "Open media", icon: menu.mediaType === "image" ? ImageIcon : Video, fn: () => openLink(menu.mediaUrl!) });
    actions.push({ label: "Copy media address", icon: ClipboardCopy, fn: () => { void copy(menu.mediaUrl!, "Media link"); } });
    actions.push({ label: "Save media", icon: Download, fn: () => saveMedia(menu.mediaUrl!) });
    if (menu.video) actions.push({
      label: menu.video.paused ? "Play media" : "Pause media",
      icon: menu.video.paused ? Play : Pause,
      fn: () => { if (menu.video?.paused) void menu.video.play().catch(() => {}); else menu.video?.pause(); },
    });
  }
  if (menu.selection) actions.push({ label: "Copy selected text", icon: ClipboardCopy, fn: () => { void copy(menu.selection, "Text"); } });
  if (menu.editable) {
    actions.push({ label: "Select all", icon: ClipboardCopy, fn: () => {
      const field = menu.editable!;
      field.focus();
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.select();
      else {
        const range = document.createRange();
        range.selectNodeContents(field);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    } });
    actions.push({ label: "Paste text", icon: ClipboardCopy, fn: () => {
      const field = menu.editable!;
      field.focus();
      navigator.clipboard.readText().then(value => {
        if (!value) return;
        // insertText participates in editing events/undo of controlled React inputs.
        const applied = document.execCommand("insertText", false, value);
        if (!applied) toast.error("Paste is unavailable. Use Ctrl/⌘ + V.");
      }).catch(() => toast.error("Use Ctrl/⌘ + V to paste in this browser."));
    } });
  }

  actions.push(
    { label: "Back", icon: ArrowLeft, fn: () => window.history.back() },
    { label: "Forward", icon: ArrowRight, fn: () => window.history.forward() },
    { label: "Reload page", icon: RefreshCw, fn: () => window.location.reload() },
    { label: "Copy page link", icon: Link2, fn: () => { void copy(menu.pageUrl, "Page link"); } },
    { label: "Share page", icon: Share2, fn: () => { void share(); } },
    { label: "Print page", icon: Printer, fn: () => window.print() },
  );

  return createPortal(
    <div
      data-ileotaku-menu
      role="menu"
      aria-label="ÍléOtaku right-click menu"
      style={{ top: menu.y, left: menu.x }}
      className="fixed z-[9999] w-[250px] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-2xl border border-gold/25 bg-bg2 p-1.5 shadow-[0_16px_55px_rgba(0,0,0,.75)]"
    >
      <div className="border-b border-bg4 px-3 py-2 font-cinzel text-xs font-semibold text-gold">
        ÍléOtaku
      </div>
      {actions.map((action, i) => {
        const Icon = action.icon;
        return <button
          key={action.label + i}
          type="button"
          role="menuitem"
          autoFocus={i === 0}
          disabled={action.disabled}
          onClick={() => { setMenu(null); action.fn(); }}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-noto text-xs text-text hover:bg-bg4 focus-visible:bg-bg4 focus-visible:outline-none disabled:opacity-40"
        >
          <Icon className="h-4 w-4 shrink-0 text-gold" />
          {action.label}
        </button>;
      })}
      <p className="border-t border-bg4 px-3 py-2 font-noto text-[10px] text-muted">ÍléOtaku · Site actions</p>
    </div>,
    document.body
  );
}

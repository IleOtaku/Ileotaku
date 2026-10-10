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
    // Shift-right-click is an explicit escape hatch to the browser menu.
    // Editing fields retain native spellcheck, copy, paste, and accessibility.
    if (event.shiftKey || event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("input, textarea, select, [contenteditable], [data-native-context-menu]")) return;

    const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
    const image = target.closest("img") as HTMLImageElement | null;
    const media = target.closest("video, audio") as HTMLMediaElement | null;
    const mediaUrl = safeUrl(image?.currentSrc || image?.src || media?.currentSrc || media?.src);
    const linkUrl = safeUrl(anchor?.href);
    const selection = window.getSelection()?.toString().trim().slice(0, 4000) || "";

    event.preventDefault();
    const maxWidth = 262;
    const maxHeight = 490;
    setMenu({
      x: Math.min(event.clientX, Math.max(8, window.innerWidth - maxWidth - 8)),
      y: Math.min(event.clientY, Math.max(8, window.innerHeight - maxHeight - 8)),
      pageUrl: window.location.href,
      selection, linkUrl, mediaUrl,
      mediaType: image ? "image" : media?.tagName.toLowerCase() === "video" ? "video" : media ? "audio" : null,
      video: media,
    });
  }, []);

  useEffect(() => {
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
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
      toast.error("Clipboard access is unavailable. Try Shift + right-click.");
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
      <p className="border-t border-bg4 px-3 py-2 font-noto text-[10px] text-muted">Shift + right-click for browser options</p>
    </div>,
    document.body
  );
}

"use client";

import { useEffect, useState, useCallback, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpToLine, Bookmark, BookOpen, Camera, ChevronLeft,
  ChevronRight, ClipboardCopy, ClipboardPaste, Compass, Download, ExternalLink, Film, Filter, Home,
  Image as ImageIcon, Info, Link2, List, Maximize, Megaphone, MessageCircle, Palette, Paperclip, Pause,
  Phone, Play, Plus, Printer, RefreshCw, RotateCw, Search, Settings, Share2, Shield, Sparkles, Sun,
  TextSelect, User, Users, Video, PanelTop,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { buildSiteMenu, type MenuCommand, type MenuIcon, type MenuItem, type PageAction, type SiteMenu } from "@/lib/siteMenu";

const ICONS: Record<MenuIcon, ComponentType<{ className?: string }>> = {
  back: ArrowLeft, forward: ArrowRight, reload: RotateCw, link: Link2, share: Share2, print: Printer,
  external: ExternalLink, copy: ClipboardCopy, image: ImageIcon, video: Video, download: Download, play: Play,
  pause: Pause, search: Search, paste: ClipboardPaste, select: TextSelect, plus: Plus, sparkles: Sparkles,
  users: Users, home: Home, compass: Compass, film: Film, list: List, up: ArrowUp, down: ArrowDown,
  left: ChevronLeft, right: ChevronRight, message: MessageCircle, phone: Phone, camera: Camera, info: Info,
  paperclip: Paperclip, filter: Filter, palette: Palette, settings: Settings, book: BookOpen,
  bookmark: Bookmark, fullscreen: Maximize, user: User, tab: PanelTop, refresh: RefreshCw,
  megaphone: Megaphone, shield: Shield, arrowUp: ArrowUpToLine, sun: Sun,
};

/** Areas that open their own right-click menu (feed slides, DM bubbles, video players, protected
 * media). The site menu stays out of the way there. */
const OWN_MENU = [
  "[data-ileotaku-menu]", "[data-ileotaku-own-menu]", "[data-ileotaku-private-media]", "[data-ileotaku-dm-bubble]",
  "[data-ileotaku-feed-video]", "[data-feed-slide]", "[data-ileotaku-video-player]",
].join(", ");

interface OpenMenu {
  x: number;
  y: number;
  menu: SiteMenu;
  editable: HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
  media: HTMLMediaElement | null;
  mediaUrl: string | null;
}

function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, window.location.href);
    return ["https:", "http:", "blob:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

function visible(el: Element): boolean {
  if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return false;
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
}

/** The first on-screen control for an action, preferring one inside the menu's own page area. */
function findControl(action: string): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>(`[data-menu-action="${CSS.escape(action)}"]`));
  return all.find(visible) ?? null;
}

function pageActions(): PageAction[] {
  const seen = new Map<string, PageAction>();
  document.querySelectorAll<HTMLElement>("[data-menu-action]").forEach((el) => {
    const id = el.dataset.menuAction;
    if (!id || seen.has(id) || !visible(el)) return;
    seen.set(id, { id, label: el.dataset.menuLabel });
  });
  return Array.from(seen.values());
}

function pageTabs(): HTMLElement[] {
  const row = Array.from(document.querySelectorAll<HTMLElement>("[data-menu-tabs]")).find(visible);
  return row ? Array.from(row.querySelectorAll<HTMLElement>('[role="tab"]')) : [];
}

export default function SiteContextMenu() {
  const [open, setOpen] = useState<OpenMenu | null>(null);
  const router = useRouter();
  const user = useAuth((s) => s.user);

  const onContextMenu = useCallback((event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    // Let the browser's own menu through with Shift held, for anyone who needs "Inspect" etc.
    if (event.shiftKey) { setOpen(null); return; }
    event.preventDefault();
    // Do not stop propagation: feed slides and message bubbles open their own React menus.
    if (target.closest(OWN_MENU)) { setOpen(null); return; }

    const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
    const image = target.closest("img") as HTMLImageElement | null;
    const media = target.closest("video, audio") as HTMLMediaElement | null;
    // Private chats: the DM area gets the Messages menu, but never open / copy / save for its
    // photos, videos or links. DM media has its own download rules (view-once, no-download).
    const privateArea = !!target.closest("[data-ileotaku-dm-area]");
    const noMedia = privateArea || !!target.closest("[data-ileotaku-no-media-menu]");
    const mediaUrl = noMedia ? null : safeUrl(image?.currentSrc || image?.src || media?.currentSrc || media?.src);
    const editable = target.closest('input:not([type="hidden"]), textarea, [contenteditable="true"]') as HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
    const password = editable instanceof HTMLInputElement && editable.type === "password";
    const selection = password ? "" :
      editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement
        ? editable.value.slice(editable.selectionStart ?? 0, editable.selectionEnd ?? 0).slice(0, 4000)
        : window.getSelection()?.toString().trim().slice(0, 4000) || "";
    const tabs = pageTabs();

    const menu = buildSiteMenu({
      pageUrl: window.location.href,
      pathname: window.location.pathname,
      search: window.location.search,
      pageTitle: document.title,
      signedIn: !!user,
      actions: pageActions(),
      tabs: tabs.map((tab) => ({ label: tab.textContent?.trim() ?? "", selected: tab.getAttribute("aria-selected") === "true" })),
      link: privateArea ? null : safeUrl(anchor?.href),
      media: mediaUrl ? { url: mediaUrl, kind: image ? "image" : media?.tagName === "VIDEO" ? "video" : "audio", paused: media ? media.paused : null } : null,
      selection,
      editable: !!editable && !password,
      fullscreen: !!document.fullscreenElement,
      scrolled: window.scrollY > 400,
    });

    const rows = menu.sections.reduce((n, s) => n + s.items.length + (s.title ? 1 : 0), 0);
    const width = 264;
    const height = Math.min(window.innerHeight - 16, 96 + rows * 33 + menu.sections.length * 9);
    setOpen({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
      menu, editable: password ? null : editable, media: noMedia ? null : media, mediaUrl,
    });
  }, [user]);

  useEffect(() => {
    document.addEventListener("contextmenu", onContextMenu, true);
    return () => document.removeEventListener("contextmenu", onContextMenu, true);
  }, [onContextMenu]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest("[data-ileotaku-menu]")) close();
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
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
  }, [open]);

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch {
      toast.error("Clipboard access is unavailable. Try Ctrl/⌘ + C.");
    }
  }

  function run(command: MenuCommand, state: OpenMenu) {
    switch (command.type) {
      case "go": router.push(command.href); break;
      case "newTab": window.open(command.href, "_blank", "noopener,noreferrer"); break;
      case "press": {
        const control = findControl(command.action);
        if (!control) { toast.error("That isn't available right now."); break; }
        if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) control.focus();
        else control.click();
        break;
      }
      case "tab": pageTabs()[command.index]?.click(); break;
      case "key": window.dispatchEvent(new KeyboardEvent("keydown", { key: command.key, bubbles: true })); break;
      case "copy": void copy(command.text, command.what); break;
      case "share":
        if (navigator.share) {
          navigator.share({ title: command.title, url: command.url }).catch((error: Error) => {
            if (error?.name !== "AbortError") toast.error("Sharing unavailable.");
          });
        } else void copy(command.url, "Link");
        break;
      case "back": window.history.back(); break;
      case "forward": window.history.forward(); break;
      case "reload": window.location.reload(); break;
      case "print": window.print(); break;
      case "top": window.scrollTo({ top: 0, behavior: "smooth" }); break;
      case "fullscreen":
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void document.documentElement.requestFullscreen?.().catch(() => toast.error("Full screen isn't available here."));
        break;
      case "saveMedia": {
        if (!state.mediaUrl) break;
        // Browser cross-origin download rules still apply; this never bypasses access controls.
        const a = document.createElement("a");
        a.href = state.mediaUrl;
        a.download = state.mediaUrl.split("/").pop()?.split("?")[0] || "ileotaku-media";
        a.rel = "noopener noreferrer";
        document.body.appendChild(a);
        a.click();
        a.remove();
        break;
      }
      case "toggleMedia":
        if (state.media?.paused) void state.media.play().catch(() => {});
        else state.media?.pause();
        break;
      case "selectAll": {
        const field = state.editable;
        if (!field) break;
        field.focus();
        if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.select();
        else {
          const range = document.createRange();
          range.selectNodeContents(field);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        }
        break;
      }
      case "paste": {
        const field = state.editable;
        if (!field) break;
        field.focus();
        navigator.clipboard.readText().then((value) => {
          if (!value) return;
          // insertText goes through the editing pipeline, so React inputs and undo both see it.
          if (!document.execCommand("insertText", false, value)) toast.error("Paste is unavailable. Use Ctrl/⌘ + V.");
        }).catch(() => toast.error("Use Ctrl/⌘ + V to paste in this browser."));
        break;
      }
    }
  }

  if (!open || typeof document === "undefined") return null;

  const choose = (item: MenuItem) => { const state = open; setOpen(null); run(item.command, state); };
  const firstId = open.menu.sections[0]?.items[0]?.id;

  return createPortal(
    <div
      data-ileotaku-menu
      role="menu"
      aria-label={`${open.menu.title} menu`}
      style={{ top: open.y, left: open.x }}
      className="fixed z-[9999] w-[264px] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-2xl border border-gold/25 bg-bg2 p-1.5 shadow-[0_16px_55px_rgba(0,0,0,.75)]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-bg4 px-2 pb-1.5 pt-1">
        <span className="truncate pl-1 font-cinzel text-xs font-semibold text-gold">{open.menu.title}</span>
        <div className="flex shrink-0 items-center gap-0.5">
          {open.menu.nav.map((item) => {
            const Icon = ICONS[item.icon];
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                aria-label={item.label}
                title={item.label}
                onClick={() => choose(item)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-bg4 hover:text-text focus-visible:bg-bg4 focus-visible:outline-none"
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
        </div>
      </div>
      {open.menu.sections.map((section, s) => (
        <div key={s} role="group" aria-label={section.title} className={s > 0 ? "mt-1 border-t border-bg4 pt-1" : "pt-1"}>
          {section.title && <p className="px-3 pb-0.5 pt-1 font-syne text-[10px] font-semibold uppercase tracking-wider text-muted">{section.title}</p>}
          {section.items.map((item) => {
            const Icon = ICONS[item.icon];
            const autoFocus = s === 0 && item.id === firstId;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                autoFocus={autoFocus}
                aria-current={item.current ? "page" : undefined}
                onClick={() => choose(item)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-noto text-xs hover:bg-bg4 focus-visible:bg-bg4 focus-visible:outline-none ${item.current ? "text-gold" : "text-text"}`}
              >
                <Icon className="h-4 w-4 shrink-0 text-gold" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.current && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-gold" aria-hidden />}
              </button>
            );
          })}
        </div>
      ))}
      <p className="mt-1 border-t border-bg4 px-3 pb-1 pt-2 font-noto text-[10px] text-muted">Shift + right-click for the browser menu</p>
    </div>,
    document.body
  );
}

"use client";

import { useRef, useState, type ReactNode, type TouchEvent as ReactTouchEvent } from "react";
import { Archive, Pin, PinOff, Trash2 } from "lucide-react";

const ACTION_W = 72;
const OPEN_W = ACTION_W * 3;

/**
 * A chat in the list. On phones, swipe left to reveal Pin, Archive and Delete (like iOS Mail,
 * WhatsApp and Telegram); on desktop the same actions appear on hover. Only one row is open at a time
 * (`open`/`onOpenChange` are owned by the list).
 */
export default function InboxSwipeRow({
  pinned,
  open,
  onOpenChange,
  onPin,
  onArchive,
  onDelete,
  children,
}: {
  pinned: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPin: () => void;
  onArchive: () => void;
  onDelete: () => void;
  children: ReactNode;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef<{ x: number; y: number; base: number; decided: "h" | "v" | null } | null>(null);
  const offset = drag ?? (open ? -OPEN_W : 0);

  function onTouchStart(e: ReactTouchEvent) {
    const t = e.touches[0];
    start.current = { x: t.clientX, y: t.clientY, base: open ? -OPEN_W : 0, decided: null };
  }
  function onTouchMove(e: ReactTouchEvent) {
    const s = start.current;
    if (!s) return;
    const t = e.touches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (!s.decided) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) s.decided = "h";
      else if (Math.abs(dy) > 10) s.decided = "v";
      else return;
    }
    if (s.decided !== "h") return;
    setDrag(Math.max(-OPEN_W - 24, Math.min(0, s.base + dx)));
  }
  function onTouchEnd() {
    const s = start.current;
    start.current = null;
    if (s?.decided === "h" && drag !== null) onOpenChange(drag < -OPEN_W / 2);
    setDrag(null);
  }

  const act = (fn: () => void) => () => {
    onOpenChange(false);
    fn();
  };

  return (
    <div className="group relative mx-2 my-1 shrink-0 overflow-hidden rounded-2xl" data-testid="inbox-row">
      {/* Swipe actions (phones) */}
      {/* Only drawn while the row is pulled, so no colour peeks out at the rounded edges. */}
      <div
        className={`absolute inset-y-0 right-0 flex sm:hidden ${offset < 0 ? "" : "invisible"}`}
        style={{ width: OPEN_W }}
        aria-hidden={!open}
      >
        <button type="button" onClick={act(onPin)} className="flex flex-1 flex-col items-center justify-center gap-1 bg-gold/80 font-noto text-[11px] font-semibold text-bg" tabIndex={open ? 0 : -1}>
          {pinned ? <PinOff className="h-5 w-5" /> : <Pin className="h-5 w-5" />}
          {pinned ? "Unpin" : "Pin"}
        </button>
        <button type="button" onClick={act(onArchive)} className="flex flex-1 flex-col items-center justify-center gap-1 bg-bg5 font-noto text-[11px] font-semibold text-text" tabIndex={open ? 0 : -1}>
          <Archive className="h-5 w-5" /> Archive
        </button>
        <button type="button" onClick={act(onDelete)} className="flex flex-1 flex-col items-center justify-center gap-1 bg-red-600 font-noto text-[11px] font-semibold text-white" tabIndex={open ? 0 : -1}>
          <Trash2 className="h-5 w-5" /> Delete
        </button>
      </div>
      <div
        className="relative bg-bg2"
        style={{
          transform: offset ? `translateX(${offset}px)` : undefined,
          transition: drag === null ? "transform 240ms cubic-bezier(.2,.9,.3,1)" : undefined,
          touchAction: "pan-y",
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onClickCapture={(e) => {
          // A tap on an open row closes it instead of opening the chat.
          if (open) {
            e.stopPropagation();
            e.preventDefault();
            onOpenChange(false);
          }
        }}
      >
        {children}
        {/* Hover actions (desktop) */}
        <div className="absolute right-2 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded-full bg-bg2/90 opacity-0 shadow-lg backdrop-blur transition-opacity group-hover:opacity-100 sm:flex">
          <button type="button" onClick={onPin} aria-label={pinned ? "Unpin chat" : "Pin chat"} className="flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-gold2">
            {pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
          </button>
          <button type="button" onClick={onArchive} aria-label="Archive conversation" className="flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-text">
            <Archive className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={onDelete} aria-label="Delete conversation" className="flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-bg4 hover:text-clay2">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

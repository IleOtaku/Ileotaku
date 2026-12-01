"use client";

import { useRef, useState, type HTMLAttributes, type ReactNode, type TouchEvent as ReactTouchEvent } from "react";
import { Reply } from "lucide-react";

/** How far (px, after resistance) a row must travel to count as "reply". */
const TRIGGER_PX = 56;
const MAX_PX = 84;
const DOUBLE_TAP_MS = 280;
/** Taps on these never count towards a double tap (play buttons, links, sliders, media). */
const INTERACTIVE = "button, a, input, textarea, video, img, [role='slider'], [role='link'], [role='button']";

interface SwipeToReplyProps extends Omit<HTMLAttributes<HTMLDivElement>, "onDoubleClick"> {
  onReply: () => void;
  /** Double tap (or double click) on the bubble: quick reaction. */
  onDoubleTap?: () => void;
  disabled?: boolean;
  children: ReactNode;
}

/**
 * A message row you can swipe right on to reply (phones), and double tap to react, the way WhatsApp
 * and Telegram work. Vertical scrolling is untouched: the swipe only engages once the finger moves
 * clearly sideways. The row is only transformed while it's actually moving, so menus inside it
 * (fixed-position overlays) aren't affected.
 */
export default function SwipeToReply({ onReply, onDoubleTap, disabled, children, className, style, ...rest }: SwipeToReplyProps) {
  const [dx, setDx] = useState(0);
  const [settling, setSettling] = useState(false);
  const start = useRef<{ x: number; y: number; decided: "swipe" | "scroll" | null; armed: boolean } | null>(null);
  const lastTap = useRef(0);

  function onTouchStart(e: ReactTouchEvent<HTMLDivElement>) {
    if (disabled || e.touches.length !== 1) return;
    const t = e.touches[0];
    start.current = { x: t.clientX, y: t.clientY, decided: null, armed: false };
    setSettling(false);
  }

  function onTouchMove(e: ReactTouchEvent<HTMLDivElement>) {
    const s = start.current;
    if (!s) return;
    const t = e.touches[0];
    const mx = t.clientX - s.x;
    const my = t.clientY - s.y;
    if (!s.decided) {
      if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) s.decided = "scroll";
      else if (mx > 10 && mx > Math.abs(my) * 1.3) s.decided = "swipe";
      else return;
    }
    if (s.decided !== "swipe") return;
    // Rubber-band: it gets harder to pull the further it goes.
    const travel = Math.min(MAX_PX, Math.max(0, mx) * 0.55);
    if (travel >= TRIGGER_PX && !s.armed) {
      s.armed = true;
      navigator.vibrate?.(8);
    } else if (travel < TRIGGER_PX && s.armed) {
      s.armed = false;
    }
    setDx(travel);
  }

  function onTouchEnd(e: ReactTouchEvent<HTMLDivElement>) {
    const s = start.current;
    start.current = null;
    if (s?.decided === "swipe") {
      if (s.armed) onReply();
      setSettling(true);
      setDx(0);
      lastTap.current = 0;
      return;
    }
    // A clean tap (no movement): two of them quickly is a double tap.
    if (!s?.decided && onDoubleTap && !(e.target as HTMLElement).closest(INTERACTIVE)) {
      const now = Date.now();
      if (now - lastTap.current < DOUBLE_TAP_MS) {
        lastTap.current = 0;
        onDoubleTap();
      } else {
        lastTap.current = now;
      }
    }
  }

  const progress = Math.min(1, dx / TRIGGER_PX);
  return (
    <div
      {...rest}
      className={className}
      style={{ ...style, touchAction: "pan-y" }}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => {
        start.current = null;
        setSettling(true);
        setDx(0);
      }}
      onDoubleClick={(e) => {
        if (!onDoubleTap || disabled || (e.target as HTMLElement).closest(INTERACTIVE)) return;
        window.getSelection()?.removeAllRanges();
        onDoubleTap();
      }}
    >
      {dx > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute left-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-bg4/90 text-gold2"
          style={{ opacity: progress, transform: `translateY(-50%) scale(${0.6 + progress * 0.4})` }}
        >
          <Reply className="h-4 w-4" />
        </span>
      )}
      <div
        className="flex min-w-0 flex-1 items-end gap-2"
        style={{
          justifyContent: "inherit",
          transform: dx > 0 ? `translateX(${dx}px)` : undefined,
          transition: settling ? "transform 220ms cubic-bezier(.2,.9,.3,1.2)" : undefined,
        }}
        onTransitionEnd={() => setSettling(false)}
      >
        {children}
      </div>
    </div>
  );
}

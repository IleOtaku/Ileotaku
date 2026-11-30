"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * Which slide of a vertical feed is on screen: the element at the centre of the scroll container that
 * carries `data-feed-index`. Robust to ads or other cards mixed in between slides. Updated at most once
 * per frame while scrolling.
 */
export function useActiveSlide(containerRef: RefObject<HTMLElement | null>, deps: unknown[] = []): number {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest<HTMLElement>("[data-feed-index]");
      const index = hit ? Number(hit.dataset.feedIndex) : NaN;
      if (Number.isFinite(index)) setActive(index);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    el.addEventListener("scroll", onScroll, { passive: true });
    frame = requestAnimationFrame(update);
    return () => { el.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, ...deps]);
  return active;
}

/** How many slides either side of the one on screen stay mounted; the rest are empty placeholders. */
export const SLIDE_WINDOW = 2;

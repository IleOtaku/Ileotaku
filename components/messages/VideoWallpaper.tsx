"use client";
import { useEffect, useRef } from "react";
export default function VideoWallpaper({ url }: { url: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const player = ref.current;
    if (!player) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    const sync = () => { if (visible && !document.hidden && !motion.matches) void player.play().catch(() => {}); else player.pause(); };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(player); motion.addEventListener("change", sync); document.addEventListener("visibilitychange", sync);
    return () => { player.pause(); observer.disconnect(); motion.removeEventListener("change", sync); document.removeEventListener("visibilitychange", sync); };
  }, [url]);
  let safe = "";
  try { const value = new URL(url); if (value.protocol === "https:" && !value.username && !value.password) safe = value.href; } catch {}
  return safe ? <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden="true"><video ref={ref} src={safe} muted loop playsInline className="h-full w-full object-cover opacity-40" /></div> : null;
}

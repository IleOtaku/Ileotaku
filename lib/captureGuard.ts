"use client";

import { useEffect, useState } from "react";

/**
 * Browsers can't block screenshots or screen recording the way the Android app does, so private
 * messages get every deterrent a web page has: the content disappears when the tab loses focus
 * (snipping tools and recorder pickers take focus first), on the screenshot shortcuts the page
 * can see, and when printing, and the clipboard is cleared after a Print Screen.
 */
export function isCaptureShortcut(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): boolean {
  if (e.key === "PrintScreen" || e.code === "PrintScreen") return true;
  // macOS: Cmd+Shift+3/4/5/6. Windows: Win+Shift+S shows as Meta+Shift+S where the page sees it.
  if (e.metaKey && e.shiftKey && /^(Digit[3-6]|KeyS)$/.test(e.code)) return true;
  // Ctrl+P / Cmd+P print, and Ctrl/Cmd+S save.
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^Key[PS]$/.test(e.code)) return true;
  return false;
}

export function useCaptureGuard(active: boolean): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => setHidden(document.hidden || !document.hasFocus());
    const hideNow = () => setHidden(true);
    const onKey = (e: KeyboardEvent) => {
      if (!isCaptureShortcut(e)) return;
      if (e.ctrlKey || e.metaKey) e.preventDefault();
      setHidden(true);
      if (e.key === "PrintScreen" || e.code === "PrintScreen") void navigator.clipboard?.writeText("").catch(() => {});
      clearTimeout(timer);
      timer = setTimeout(check, 1500);
    };
    const first = setTimeout(check, 0);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("blur", hideNow);
    window.addEventListener("focus", check);
    window.addEventListener("beforeprint", hideNow);
    window.addEventListener("afterprint", check);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    return () => {
      clearTimeout(first);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("blur", hideNow);
      window.removeEventListener("focus", check);
      window.removeEventListener("beforeprint", hideNow);
      window.removeEventListener("afterprint", check);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
    };
  }, [active]);
  return active && hidden;
}

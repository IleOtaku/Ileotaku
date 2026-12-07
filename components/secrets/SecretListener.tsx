"use client";

import { useEffect } from "react";
import { unlockSecret } from "@/lib/secrets";
import { playRain } from "./SecretFx";

const KONAMI = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];

/** Listens for the hidden inputs (the Konami code on a keyboard). Renders nothing. */
export default function SecretListener() {
  useEffect(() => {
    let i = 0;
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      i = key === KONAMI[i] ? i + 1 : key === KONAMI[0] ? 1 : 0;
      if (i === KONAMI.length) {
        i = 0;
        playRain(["🎮", "👾", "🕹️", "⭐"], { title: "+30 lives", subtitle: "Some codes never die." }, "konami");
        void unlockSecret("konami");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

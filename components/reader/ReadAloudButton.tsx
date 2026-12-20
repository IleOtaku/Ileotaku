"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Headphones, Pause, Play, Square, X } from "lucide-react";
import { speechChunks } from "@/lib/speech";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
const HIGHLIGHT = ["ring-2", "ring-gold/60", "rounded-md", "bg-gold/10"];

/**
 * Listen mode (Platinum): reads the open prose chapter aloud with the device's own voices, no
 * server or cost involved. The paragraph being read is highlighted and kept in view; speed can be
 * changed while it plays. Free readers get a short explanation and a link to Platinum instead.
 */
export default function ReadAloudButton({
  paragraphs, paragraphRefs, member, chapterKey,
}: {
  paragraphs: string[];
  paragraphRefs: { readonly current: (HTMLElement | null)[] };
  member: boolean;
  chapterKey: string;
}) {
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "playing" | "paused">("idle");
  const [speed, setSpeed] = useState<number>(1);
  const [current, setCurrent] = useState(-1);
  const run = useRef(0);
  const position = useRef({ paragraph: 0 });

  useEffect(() => {
    const t = setTimeout(() => setSupported(typeof window !== "undefined" && "speechSynthesis" in window), 0);
    return () => clearTimeout(t);
  }, []);

  // A new chapter (or leaving the page) stops the voice.
  useEffect(() => () => {
    run.current++;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }, [chapterKey]);

  useEffect(() => {
    const els = paragraphRefs.current;
    if (current < 0) return;
    const el = els[current];
    el?.classList.add(...HIGHLIGHT);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    return () => { el?.classList.remove(...HIGHLIGHT); };
  }, [current, paragraphRefs]);

  function speakFrom(paragraph: number, rate = speed) {
    const synth = window.speechSynthesis;
    synth.cancel();
    const id = ++run.current;
    const queue: { text: string; paragraph: number }[] = [];
    for (let p = paragraph; p < paragraphs.length; p++) for (const text of speechChunks(paragraphs[p])) queue.push({ text, paragraph: p });
    if (!queue.length) return;
    const lang = document.documentElement.lang || "en";
    const voice = synth.getVoices().find((v) => v.lang?.toLowerCase().startsWith(lang.slice(0, 2)) && v.localService) ?? null;
    let i = 0;
    const next = () => {
      if (id !== run.current) return;
      if (i >= queue.length) { setState("idle"); setCurrent(-1); return; }
      const item = queue[i++];
      position.current.paragraph = item.paragraph;
      setCurrent(item.paragraph);
      const u = new SpeechSynthesisUtterance(item.text);
      u.rate = rate;
      if (voice) u.voice = voice;
      u.onend = next;
      u.onerror = (e) => { if (e.error !== "interrupted" && e.error !== "canceled") next(); };
      synth.speak(u);
    };
    setState("playing");
    next();
  }

  function toggle() {
    const synth = window.speechSynthesis;
    if (state === "playing") { synth.pause(); setState("paused"); return; }
    if (state === "paused") { synth.resume(); setState("playing"); return; }
    // Start from the first paragraph on screen, so it picks up where they are.
    const els = paragraphRefs.current;
    const start = Math.max(0, els.findIndex((el) => el && el.getBoundingClientRect().bottom > 80));
    speakFrom(start);
  }

  function stop() {
    run.current++;
    window.speechSynthesis.cancel();
    setState("idle");
    setCurrent(-1);
  }

  function changeSpeed(next: number) {
    setSpeed(next);
    if (state !== "idle") speakFrom(position.current.paragraph, next);
  }

  if (!supported || paragraphs.length === 0) return null;

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Listen to this chapter"
        aria-expanded={open}
        className={`rounded-full p-2 hover:bg-bg3 hover:text-clay2 ${state !== "idle" ? "text-gold" : "text-text"}`}
      >
        <Headphones className="h-5 w-5" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-2xl border border-bg4 bg-bg2 p-4 shadow-2xl">
          <div className="flex items-start justify-between gap-2">
            <p className="font-syne text-sm font-semibold text-text">Listen mode</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="-mr-1 -mt-1 rounded-full p-1 text-muted hover:text-text">
              <X className="h-4 w-4" />
            </button>
          </div>
          {member ? (
            <>
              <p className="mt-1 font-noto text-xs text-muted">Reads this chapter aloud from where you are, with your device&apos;s voice.</p>
              <div className="mt-3 flex items-center gap-2">
                <button type="button" onClick={toggle} className="btn-primary px-4 py-2 text-xs">
                  {state === "playing" ? <><Pause className="h-3.5 w-3.5" /> Pause</> : <><Play className="h-3.5 w-3.5" /> {state === "paused" ? "Resume" : "Play"}</>}
                </button>
                {state !== "idle" && (
                  <button type="button" onClick={stop} className="btn-ghost px-3 py-2 text-xs"><Square className="h-3.5 w-3.5" /> Stop</button>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Reading speed">
                {SPEEDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => changeSpeed(s)}
                    aria-pressed={speed === s}
                    className={`rounded-full px-2.5 py-1 font-syne text-[11px] font-semibold ${speed === s ? "bg-gold text-bg" : "border border-bg4 text-muted hover:text-text"}`}
                  >
                    {s}x
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <p className="mt-1 font-noto text-xs text-muted">Have any chapter read aloud while you cook, commute or rest your eyes. Listen mode comes with Platinum.</p>
              <Link href="/pricing" className="btn-primary mt-3 inline-flex px-4 py-2 text-xs">Get Platinum</Link>
            </>
          )}
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { RotateCcw, X } from "lucide-react";
import { forgetInterest, getTopInterests, resetFeedInterests, type TopInterests } from "@/lib/feedPreferences";

/**
 * "Your For You": what the feed has learned this person is into (on this device only), with a way to
 * drop a topic or start fresh. Learning comes from how they watch: see lib/feedPreferences.ts.
 */
export default function YourInterests({ uid, onReset }: { uid?: string; onReset: () => void }) {
  const [top, setTop] = useState<TopInterests | null>(null);
  // Re-read now and then: the model changes as they scroll.
  useEffect(() => {
    const refresh = () => setTop(getTopInterests(uid, 6));
    refresh();
    const timer = setInterval(refresh, 15_000);
    return () => clearInterval(timer);
  }, [uid]);
  if (!top) return null;
  const learning = top.creators.length + top.sounds.length + top.works.length;

  return (
    <section data-testid="your-interests" aria-label="Your For You" className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <p className="mb-2 font-syne text-[10px] font-bold uppercase tracking-[0.22em] text-gold/75">Your For You</p>
      {top.tags.length === 0 && learning === 0 ? (
        <p className="font-noto text-xs leading-relaxed text-white/55">
          Watch, like and skip as usual. Your feed learns what you&apos;re into from how you watch, on this device only.
        </p>
      ) : (
        <>
          {top.tags.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {top.tags.map((tag) => (
                <li key={tag} className="flex items-center gap-1 rounded-full border border-white/10 bg-black/30 py-1 pl-2.5 pr-1 font-noto text-xs text-white/80">
                  <Link href={`/feed/tag/${encodeURIComponent(tag)}`} className="hover:text-white">#{tag}</Link>
                  <button
                    type="button"
                    aria-label={`Show less #${tag}`}
                    onClick={() => { forgetInterest(uid, `t:${tag}`); setTop(getTopInterests(uid, 6)); }}
                    className="rounded-full p-0.5 text-white/40 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {learning > 0 && (
            <p className="mt-2 font-noto text-[11px] text-white/45">
              Also learning from {top.creators.length} {top.creators.length === 1 ? "creator" : "creators"}
              {top.sounds.length > 0 ? `, ${top.sounds.length} ${top.sounds.length === 1 ? "sound" : "sounds"}` : ""}
              {top.works.length > 0 ? ` and ${top.works.length} ${top.works.length === 1 ? "series" : "series"}` : ""} you keep watching.
            </p>
          )}
        </>
      )}
      <button
        type="button"
        onClick={() => { resetFeedInterests(uid); setTop(getTopInterests(uid, 6)); onReset(); }}
        className="mt-3 flex items-center gap-1.5 font-noto text-xs text-white/55 hover:text-white"
      >
        <RotateCcw className="h-3.5 w-3.5" /> Refresh your For You
      </button>
    </section>
  );
}

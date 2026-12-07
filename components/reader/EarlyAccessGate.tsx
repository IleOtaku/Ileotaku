"use client";

import Link from "next/link";
import { Rocket } from "lucide-react";
import { EARLY_ACCESS_DAYS, earlyAccessLabel } from "@/lib/earlyAccess";

/** Shown to non-members on a chapter in Platinum early access (lib/earlyAccess.ts). */
export default function EarlyAccessGate({ chapterLabel, until }: { chapterLabel: string; until: number }) {
  const hours = Math.max(1, Math.ceil((until - Date.now()) / 3_600_000));
  const wait = hours >= 48 ? `${Math.ceil(hours / 24)} days` : `${hours} hour${hours === 1 ? "" : "s"}`;
  return (
    <div className="flex flex-1 items-center justify-center bg-bg px-4 py-16">
      <div className="w-full max-w-md rounded-3xl border border-plat/30 bg-bg2 p-7 text-center shadow-[0_20px_60px_#00000055]">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-plat/15 text-plat">
          <Rocket className="h-7 w-7" />
        </span>
        <p className="mt-4 font-syne text-xs uppercase tracking-[0.25em] text-plat">Platinum early access</p>
        <h2 className="mt-2 font-cinzel text-2xl text-text">{chapterLabel}</h2>
        <p className="mt-3 font-noto text-sm text-muted">
          Platinum members are reading this now. It opens for everyone in about {wait}, on {earlyAccessLabel(until)}.
        </p>
        <Link href="/pricing#platinum" className="btn-gold mt-6 inline-flex w-full justify-center">Read it now with Platinum</Link>
        <p className="mt-3 font-noto text-xs text-muted">Creators choose which chapters go out {EARLY_ACCESS_DAYS} days early. You&apos;ll also get monthly chapter credits, offline reading and no ads.</p>
      </div>
    </div>
  );
}

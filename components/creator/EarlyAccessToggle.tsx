"use client";

import { Rocket } from "lucide-react";
import { EARLY_ACCESS_DAYS } from "@/lib/earlyAccess";

/** Creator opt-in: release this chapter to Platinum members first (lib/earlyAccess.ts). */
export default function EarlyAccessToggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-plat/30 bg-plat/5 p-3">
      <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="flex items-center gap-1.5 font-syne text-xs font-semibold text-text">
          <Rocket className="h-3.5 w-3.5 text-plat" /> Platinum early access
        </span>
        <span className="mt-0.5 block font-noto text-xs text-muted">
          Platinum members can read it as soon as it&apos;s published; everyone else {EARLY_ACCESS_DAYS} days later. Your followers still get notified now.
        </span>
      </span>
    </label>
  );
}

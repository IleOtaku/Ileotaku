"use client";

import { Gem, Loader2 } from "lucide-react";
import type { PlatinumCredits } from "@/lib/platinumCredits";

/** The Platinum member's way through a chapter lock: spend this month's credits instead of coins.
 * Shown above the coin option; when there aren't enough credits left it says so and the coin
 * option below still works. */
export default function PlatinumCreditUnlock({
  price,
  credits,
  busy,
  onUnlock,
}: {
  price: number;
  credits: PlatinumCredits | null;
  busy: boolean;
  onUnlock: () => void;
}) {
  if (!credits) return null;
  const enough = credits.left >= price;
  return (
    <div className="flex w-full flex-col gap-1.5" data-testid="platinum-credit-unlock">
      {enough ? (
        <button
          type="button"
          onClick={onUnlock}
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-plat to-plat2 px-4 py-2.5 font-syne text-sm font-semibold text-bg shadow-[0_8px_24px_rgba(158,207,239,0.3)] transition-transform active:scale-[0.98] disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gem className="h-4 w-4" />}
          Use {price} Platinum credit{price === 1 ? "" : "s"}
        </button>
      ) : null}
      <p className="text-center font-noto text-[11px] text-muted" data-testid="platinum-credits-left">
        {enough
          ? `${credits.left} of ${credits.allowance} Platinum credits left this month`
          : `Only ${credits.left} Platinum credit${credits.left === 1 ? "" : "s"} left this month. Unlock with coins, or wait for next month's ${credits.allowance}.`}
      </p>
    </div>
  );
}

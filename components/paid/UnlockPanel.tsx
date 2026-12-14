"use client";

import { useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Coins, Loader2, Lock } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { auth } from "@/lib/firebase";
import { getCoinBalances } from "@/lib/coinBalances";
import { usePlatinumCredits } from "@/lib/platinumCredits";
import { coinsLabel } from "@/lib/paidMedia";
import { loginHref } from "@/lib/authRedirect";
import PlatinumCreditUnlock from "@/components/reader/PlatinumCreditUnlock";

/**
 * The lock screen for a paid episode or AI Shorts part: price, the viewer's coins, Platinum credits
 * when they have them, and a way to get coins. `endpoint` and `body` say what to unlock; the price
 * shown is the server's, and the server charges its own price again whatever this shows.
 */
export default function UnlockPanel({
  price, what, endpoint, body, onUnlocked, tone = "dark", returnTo,
}: {
  price: number;
  /** "episode" or "part", for the copy. */
  what: string;
  endpoint: string;
  body: Record<string, unknown>;
  onUnlocked: () => void;
  tone?: "dark" | "overlay";
  /** Where to come back to after signing in. */
  returnTo?: string;
}) {
  const { user, profile } = useAuth();
  const [busy, setBusy] = useState(false);
  const { credits, refresh } = usePlatinumCredits(profile);
  const coins = getCoinBalances(profile).purchased;

  async function unlock(method: "coins" | "credits") {
    if (!user) return;
    setBusy(true);
    try {
      const token = await (auth.currentUser ?? user).getIdToken();
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, method }),
      });
      const result = await res.json().catch(() => ({})) as { success?: boolean; message?: string; error?: string };
      if (!res.ok || !result.success) throw new Error(result.message || result.error || "Couldn't unlock this right now.");
      toast.success(`Unlocked. Enjoy the ${what}!`);
      refresh();
      onUnlocked();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const shell = tone === "overlay"
    ? "w-full max-w-sm rounded-2xl border border-white/15 bg-black/75 p-5 text-white backdrop-blur-md"
    : "w-full max-w-sm rounded-2xl border border-gold/25 bg-bg2/95 p-5 text-text";
  const enoughCredits = !!credits && credits.left >= price;

  return (
    <div className={shell} data-testid="unlock-panel">
      <div className="mb-3 flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gold/15 text-gold"><Lock className="h-4 w-4" /></span>
        <div>
          <p className="font-syne text-sm font-bold">Unlock this {what}</p>
          <p className="font-noto text-xs opacity-70">{coinsLabel(price)} · yours to rewatch any time</p>
        </div>
      </div>
      {!user ? (
        <Link href={loginHref(returnTo ?? (typeof window !== "undefined" ? window.location.pathname + window.location.search : "/"))} className="btn-primary w-full justify-center">
          Sign in to unlock
        </Link>
      ) : (
        <div className="flex flex-col gap-2">
          <PlatinumCreditUnlock price={price} credits={credits} busy={busy} onUnlock={() => void unlock("credits")} />
          {coins >= price ? (
            <button type="button" onClick={() => void unlock("coins")} disabled={busy} className={enoughCredits ? "btn-ghost w-full justify-center" : "btn-primary w-full justify-center"} data-testid="unlock-with-coins">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />} Unlock for {coinsLabel(price)}
            </button>
          ) : !enoughCredits ? (
            <Link href="/pricing#coins" className="btn-gold w-full justify-center text-sm">Get coins</Link>
          ) : null}
          <p className="text-center font-noto text-[11px] opacity-60">
            You have {coinsLabel(coins)}. Creators earn from every unlock.
          </p>
        </div>
      )}
    </div>
  );
}

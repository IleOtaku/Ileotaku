"use client";

import EarlyAccessGate from "./EarlyAccessGate";
import { usePlatinumCredits, type PlatinumCredits } from "@/lib/platinumCredits";
import { PLATINUM_MONTHLY_CREDITS } from "@/lib/earningsConfig";
import PlatinumCreditUnlock from "./PlatinumCreditUnlock";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Coins, Loader2, Lock, Sparkles } from "lucide-react";
import {
  getLockConfig,
  isChapterUnlocked,
  unlockChapterWithCoins,
  type LockConfig,
} from "@/lib/contentLocking";
import { proxyImg } from "@/lib/manga-api";
import { getCoinBalances } from "@/lib/coinBalances";
import type { UserProfile } from "@/types";
import { loginHref } from "@/lib/authRedirect";

export interface ImportedContentGateProps {
  mangaId: string;
  chapterId: string;
  /** 0-based — chapters 1-7 (index 0-6) are always free, per getLockConfig(). */
  chapterIndex: number;
  /** The manga's ContentSource ("creator", or the legacy "african" alias getLockConfig() still
   * treats the same way). */
  source: string | undefined;
  /** Only meaningful when source is "creator"/"african" — that specific chapter's own author-set
   * coin price (see ReaderClient, which reads it off the chapter's MangaChapterSummary). */
  creatorChapterCoinPrice?: number;
  /** The chapter's Platinum early-access end (lib/earlyAccess.ts). */
  earlyAccessUntil?: unknown;
  userProfile: UserProfile | null;
  mangaTitle: string;
  chapterLabel: string;
  /** First page's image URL, used only as the coin-gate's blurred backdrop — never rendered
   * full-resolution/unblurred until the chapter is actually unlocked (that happens via
   * `children`, not this component). */
  firstPageUrl?: string;
  children: ReactNode;
  /** Called after verified access to allow the parent to fetch the chapter payload. */
  onOpened?: (chapterId: string) => void;
}

type GateState =
  | { status: "checking" }
  | { status: "open" }
  | { status: "coins"; config: LockConfig }
  | { status: "early"; until: number };

/**
 * Gates one chapter of a creator-published work behind its own author-set coin price (see
 * lib/contentLocking.ts's getLockConfig()). Renders `children` (the actual reader) untouched
 * whenever the chapter is free, Platinum-bypassed, or already unlocked; otherwise replaces it
 * with a coin-unlock overlay (or the Platinum upsell) until the reader clears it. Every unlock is
 * paid with Purchased Coins — there is no free ad-unlock path.
 */
export default function ImportedContentGate({
  mangaId,
  chapterId,
  chapterIndex,
  source,
  creatorChapterCoinPrice,
  earlyAccessUntil,
  userProfile,
  chapterLabel,
  firstPageUrl,
  children,
  onOpened,
}: ImportedContentGateProps) {
  const [state, setState] = useState<GateState>({ status: "checking" });
  const [balance, setBalance] = useState(getCoinBalances(userProfile).purchased);
  const { credits, refresh: refreshCredits } = usePlatinumCredits(userProfile);

  useEffect(() => {
    setBalance(getCoinBalances(userProfile).purchased);
  }, [userProfile?.coins, userProfile?.paidCoins, userProfile?.bonusCoins]);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "checking" });

    (async () => {
      const config = await getLockConfig(mangaId, chapterIndex, source, userProfile, creatorChapterCoinPrice, earlyAccessUntil);
      if (cancelled) return;
      if (config.reason === "early") {
        setState({ status: "early", until: config.earlyAccessUntil ?? 0 });
        return;
      }

      if (!config.locked) {
        setState({ status: "open" });
        return;
      }
      if (userProfile?.uid) {
        const already = await isChapterUnlocked(userProfile.uid, chapterId);
        if (cancelled) return;
        if (already) {
          setState({ status: "open" });
          return;
        }
      }
      setState({ status: "coins", config });
    })();

    return () => {
      cancelled = true;
    };
  }, [mangaId, chapterId, chapterIndex, source, userProfile, creatorChapterCoinPrice, earlyAccessUntil]);

  useEffect(() => {
    if (state.status === "open") onOpened?.(chapterId);
  }, [state.status, chapterId, onOpened]);

  if (state.status === "checking") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-bg">
        <Loader2 className="h-8 w-8 animate-spin text-gold" />
        <p className="font-noto text-sm text-muted">Checking chapter access...</p>
      </div>
    );
  }

  if (state.status === "open") {
    return <>{children}</>;
  }

  if (state.status === "early") {
    return <EarlyAccessGate chapterLabel={chapterLabel} until={state.until} />;
  }

  return (
    <CoinGate
      chapterLabel={chapterLabel}
      coinPrice={state.config.coinPrice ?? 0}
      balance={balance}
      signedIn={!!userProfile?.uid}
      firstPageUrl={firstPageUrl}
      credits={credits}
      onUnlock={async (method) => {
        if (!userProfile?.uid) return { success: false, message: "Sign in to unlock this chapter." };
        const result = await unlockChapterWithCoins(userProfile.uid, mangaId, chapterId, state.config.coinPrice ?? 0, method);
        if (result.success) {
          if (method === "credits") refreshCredits();
          else setBalance(result.balance ?? balance);
          setState({ status: "open" });
        }
        return result;
      }}
    >
      {children}
    </CoinGate>
  );
}

/* ---------------------------- Coin gate ---------------------------- */

function CoinGate({
  chapterLabel,
  coinPrice,
  balance,
  signedIn,
  firstPageUrl,
  credits,
  onUnlock,
  children,
}: {
  chapterLabel: string;
  signedIn: boolean;
  coinPrice: number;
  balance: number;
  firstPageUrl?: string;
  credits: PlatinumCredits | null;
  onUnlock: (method: "coins" | "credits") => Promise<{ success: boolean; message?: string }>;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [unlocking, setUnlocking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const short = balance < coinPrice;

  async function handleUnlock(method: "coins" | "credits" = "coins") {
    setUnlocking(true);
    setFailure(null);
    try {
      const result = await onUnlock(method);
      if (!result.success) setFailure(result.message ?? "Couldn't unlock this chapter. Please try again.");
      else setOpen(false);
    } finally {
      setUnlocking(false);
    }
  }

  return (
    <div className="relative flex flex-1 overflow-hidden bg-bg">
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="absolute inset-0 z-10 flex items-center justify-center px-6"
          >
            {firstPageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
            loading="lazy"
                src={proxyImg(firstPageUrl)}
                alt=""
                aria-hidden
                className="absolute inset-0 h-full w-full scale-110 object-cover"
                style={{ filter: "blur(12px)" }}
              />
            )}
            <div className="absolute inset-0 bg-bg/75" />

            <div className="relative flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl border border-bg4 bg-bg2/95 p-6 text-center shadow-2xl backdrop-blur">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gold/15 text-gold">
                <Lock className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-cinzel text-lg text-text">{chapterLabel}</h2>
                <p className="mt-1 font-noto text-sm text-muted">Unlock this chapter for {coinPrice} coins</p>
              </div>

              {signedIn && (
                <p className="flex items-center gap-1.5 font-noto text-xs text-muted">
                  <Coins className="h-3.5 w-3.5 text-gold" /> You have {balance} coins
                </p>
              )}

              {signedIn && (
                <PlatinumCreditUnlock price={coinPrice} credits={credits} busy={unlocking} onUnlock={() => void handleUnlock("credits")} />
              )}
              {!signedIn ? (
                <Link href={loginHref(pathname)} className="btn-primary w-full justify-center">Sign in to unlock</Link>
              ) : short && credits && credits.left >= coinPrice ? null : short ? (
                <div className="flex w-full flex-col items-center gap-2 rounded-xl border border-clay/40 bg-clay/10 p-3">
                  <p className="font-noto text-xs font-semibold text-clay2">
                    You need {coinPrice - balance} more coins for this chapter.
                  </p>
                  <Link href="/pricing#coins" className="btn-gold w-full justify-center text-sm">Get coins</Link>
                </div>
              ) : (
                <button type="button" onClick={() => void handleUnlock("coins")} disabled={unlocking} className={credits && credits.left >= coinPrice ? "btn-ghost w-full" : "btn-primary w-full"}>
                  {unlocking ? <Loader2 className="h-4 w-4 animate-spin" /> : `Unlock for ${coinPrice} 🪙`}
                </button>
              )}
              {failure && <p role="alert" className="font-noto text-xs text-clay2">{failure}</p>}

              {!credits && (
                <Link
                  href="/pricing"
                  className="flex items-center gap-1.5 font-noto text-xs font-semibold text-plat2 hover:underline"
                >
                  <Sparkles className="h-3 w-3" /> Or go Platinum: {PLATINUM_MONTHLY_CREDITS} chapter credits a month 💎
                </Link>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {children}
    </div>
  );
}

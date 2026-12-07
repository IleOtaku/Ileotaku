"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import toast from "react-hot-toast";
import { Coins, Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getUserProfile } from "@/lib/firestore";
import { getCoinBalances } from "@/lib/coinBalances";
import { COIN_PACKS, purchaseCoins, type CoinPack } from "@/lib/payments";
import { formatDualPrice } from "@/lib/utils";
import PaymentReviewSheet from "./PaymentReviewSheet";

/** Coin bundle grid, wired to real Paystack checkout via purchaseCoins. */
export default function CoinPackages() {
  const { user, profile } = useAuth();
  const tPricing = useTranslations("pricing");
  const [purchasingId, setPurchasingId] = useState<string | null>(null);
  const [selectedPack, setSelectedPack] = useState<CoinPack | null>(null);
  // Per-coin price of the smallest pack, so bigger packs show their real volume discount.
  const BASE_COIN_NGN = COIN_PACKS[0].priceNGN / COIN_PACKS[0].coins;

  async function handleBuy(pack: CoinPack) {
    if (!user) {
      toast.error("Sign in to buy coins.");
      return;
    }
    setPurchasingId(pack.id);
    try {
      const result = await purchaseCoins(user, pack);
      if (result.success) {
        toast.success(`${pack.coins.toLocaleString()} coins added to your wallet! 🪙`);
        const fresh = await getUserProfile(user.uid);
        useAuth.getState().setProfile(fresh);
      } else {
        toast.error(result.message ?? "Couldn't complete this purchase.");
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setPurchasingId(null);
    }
  }

  function renderPack(pack: CoinPack) {
    return (
            <div
              key={pack.id}
              className={`relative flex flex-col items-center gap-3 rounded-2xl border p-6 text-center ${
                pack.bestValue ? "border-gold bg-bg3" : "border-bg4 bg-bg2"
              }`}
            >
              {pack.bestValue && (
                <span className="absolute -top-3 rounded-full bg-gold px-3 py-1 font-syne text-[10px] font-bold text-bg">
                  Best Value
                </span>
              )}
              <Coins className="h-8 w-8 text-gold" />
              <p className="font-cinzel text-xl text-text">{pack.coins.toLocaleString()}</p>
              <p className="font-noto text-xs text-muted">coins</p>
              {pack.priceNGN / pack.coins < BASE_COIN_NGN - 0.005 && (
                <p className="font-noto text-xs text-green2">Save {Math.round((1 - pack.priceNGN / pack.coins / BASE_COIN_NGN) * 100)}% per coin</p>
              )}
              <p className="font-syne text-lg font-bold text-gold2">
                {formatDualPrice(pack.priceNGN, pack.priceUSD)}
              </p>
              {user ? (
                <button
                  type="button"
                  onClick={() => setSelectedPack(pack)}
                  disabled={purchasingId !== null}
                  className="btn-primary w-full justify-center"
                >
                  {purchasingId === pack.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    tPricing("buyNow")
                  )}
                </button>
              ) : (
                <Link href="/auth/login" className="btn-primary w-full justify-center">
                  Sign In to Buy
                </Link>
              )}
            </div>
    );
  }

  return (
    <section id="coins" className="scroll-mt-24 px-4 py-20 sm:px-6">
      <div className="mx-auto max-w-5xl">
        <div className="mb-3 text-center">
          <h2 className="font-cinzel text-2xl text-text sm:text-3xl">{tPricing("buyCoins")}</h2>
          <p className="mt-2 font-noto text-sm text-muted">
            Unlock paid chapters, send gifts and tips, and buy profile styles. Creators keep 70% of
            every chapter unlock, 80% of every gift and 85% of every tip (after VAT and payment fees).
          </p>
          <p className="mt-1.5 font-noto text-xs text-muted">
            Charged in Nigerian Naira via Paystack — USD shown is an approximate equivalent for
            reference. Your bank or card network converts to your local currency automatically.
          </p>
          {user && (
            <p className="mt-3 flex items-center justify-center gap-1.5 font-noto text-xs text-muted">
              <Coins className="h-3.5 w-3.5 text-gold2" />
              Your balance: <strong className="text-gold2">{getCoinBalances(profile).purchased.toLocaleString()} coins</strong>
            </p>
          )}
        </div>

        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {COIN_PACKS.filter((p) => !p.gifting).map(renderPack)}
        </div>
        <div className="mt-12 text-center">
          <h3 className="font-cinzel text-xl text-text">Gifting packs</h3>
          <p className="mt-1.5 font-noto text-xs text-muted">
            For the big moments: send Sakura Storms, Thunder Dragons and the Oba&apos;s Throne to the creators you love.
          </p>
        </div>
        <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {COIN_PACKS.filter((p) => p.gifting).map(renderPack)}
        </div>
        {selectedPack && (
          <PaymentReviewSheet open title={`${selectedPack.coins} ÍléOtaku Coins`}
            description="Your coins are added to your wallet as soon as Paystack confirms the payment — usually within seconds."
            amountNGN={selectedPack.priceNGN} loading={purchasingId !== null}
            onClose={() => setSelectedPack(null)}
            onConfirm={async () => { await handleBuy(selectedPack); setSelectedPack(null); }} />
        )}
      </div>
    </section>
  );
}

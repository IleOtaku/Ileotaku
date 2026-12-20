"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Check, Coins, Crown, Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { OBA_COIN_PRICES, PLATINUM_PLANS } from "@/lib/catalog";
import { getCoinBalances } from "@/lib/coinBalances";
import { loadFlair } from "@/lib/flairClient";
import { getUserProfile } from "@/lib/firestore";
import { MEMBERSHIP_LIMITS, obaActiveNow, type ObaTier } from "@/lib/oba";
import { purchasePlatinumWithCoins, subscribePlatinum } from "@/lib/payments";
import { formatDualPrice } from "@/lib/utils";
import FlairStudio from "@/components/oba/FlairStudio";
import PaymentReviewSheet from "./PaymentReviewSheet";

const MONTHLY = PLATINUM_PLANS.find((p) => p.tier === "oba_monthly")!;
const ANNUAL = PLATINUM_PLANS.find((p) => p.tier === "oba_annual")!;

const PERKS = [
  "Everything in Platinum",
  `${MEMBERSHIP_LIMITS.oba.credits.toLocaleString()} chapter credits a month (Platinum gets ${MEMBERSHIP_LIMITS.platinum.credits})`,
  "An animated name, in your choice of 7 effects, everywhere it appears",
  "An aura around your picture: petals, embers, lightning, orbiting stars, a kente crown",
  "Your own entrance when people open your profile",
  "An arrival banner when you drop into a post's live comments",
  "The Oba crown beside your name",
  `${MEMBERSHIP_LIMITS.oba.storySeconds / 60}-minute stories and ${MEMBERSHIP_LIMITS.oba.voiceSeconds / 60}-minute voice notes`,
  "Ghost mode: watch stories without showing up in the viewer list",
  `Up to ${MEMBERSHIP_LIMITS.oba.scheduled} scheduled messages at once`,
  "Every premium profile cover included",
];

/** The tier above Platinum, sold with a live studio so people can try the effects on their own name. */
export default function ObaShowcase() {
  const { user, profile } = useAuth();
  const router = useRouter();
  const [billing, setBilling] = useState<"monthly" | "annual">("monthly");
  const [busy, setBusy] = useState<"card" | "coins" | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const tier: ObaTier = billing === "monthly" ? "oba_monthly" : "oba_annual";
  const plan = billing === "monthly" ? MONTHLY : ANNUAL;
  const coinPrice = OBA_COIN_PRICES[tier];
  const balance = getCoinBalances(profile).purchased;
  const isOba = obaActiveNow(profile);

  async function finish(success: boolean, message?: string) {
    if (!success) {
      toast.error(message ?? "Couldn't complete this purchase.");
      return;
    }
    toast.success("All hail. You're Oba now. 👑");
    if (user) useAuth.getState().setProfile(await getUserProfile(user.uid));
    await loadFlair(true);
    router.push("/members");
  }

  async function payCard() {
    if (!user) return router.push("/auth/signup");
    setBusy("card");
    try {
      const r = await subscribePlatinum(user, tier);
      await finish(r.success, r.message);
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function payCoins() {
    if (!user) return router.push("/auth/signup");
    setBusy("coins");
    try {
      const r = await purchasePlatinumWithCoins(user, tier);
      await finish(r.success, r.message);
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section id="oba" className="relative overflow-hidden px-4 py-20 sm:px-6">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(212,168,67,0.18),transparent_60%)]" />
      <div className="relative mx-auto max-w-6xl">
        <div className="text-center">
          <p className="inline-flex items-center gap-2 font-syne text-sm uppercase tracking-[0.3em] text-gold">
            <Crown className="h-4 w-4 oba-crown" /> Above Platinum
          </p>
          <h2 className="mt-3 font-cinzel text-4xl font-bold sm:text-6xl">
            <span className="oba-name oba-name-gold">Oba</span>
          </h2>
          <p className="mx-auto mt-3 max-w-2xl font-noto text-base text-muted">
            For people who don&apos;t just read here. They arrive. Your name moves, your picture glows,
            and when you show up, everyone knows. Try it on your own name below.
          </p>
        </div>

        <div className="mt-10">
          <FlairStudio mode="demo" />
        </div>

        <div className="mx-auto mt-12 grid max-w-5xl gap-6 rounded-3xl border border-gold/40 bg-bg3/80 p-6 shadow-[0_0_60px_rgba(212,168,67,0.15)] sm:p-8 md:grid-cols-[1.2fr_1fr]">
          <ul className="flex flex-col gap-2.5">
            {PERKS.map((p) => (
              <li key={p} className="flex items-start gap-2 font-noto text-sm text-text">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-gold" /> {p}
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-3">
            <div className="inline-flex w-fit items-center gap-1 rounded-full border border-muted2 bg-bg p-1">
              {(["monthly", "annual"] as const).map((b) => (
                <button key={b} type="button" onClick={() => setBilling(b)}
                  className={`rounded-full px-4 py-1.5 font-syne text-sm font-semibold ${billing === b ? "bg-gold text-bg" : "text-muted"}`}>
                  {b === "monthly" ? "Monthly" : "Annual · 2 months free"}
                </button>
              ))}
            </div>
            <p className="font-cinzel text-3xl text-text">
              {formatDualPrice(plan.priceNGN, plan.priceUSD)}
              <span className="ml-1 font-noto text-xs text-muted">{billing === "monthly" ? "/month" : "/year"}</span>
            </p>
            <p className="font-noto text-xs text-gold">or {coinPrice.toLocaleString()} 🪙 coins</p>
            {isOba ? (
              <div className="rounded-2xl border border-gold/30 bg-gold/10 p-4">
                <p className="font-syne text-sm font-semibold text-gold">You&apos;re Oba until {new Date(profile!.obaUntil!).toLocaleDateString()}.</p>
                <Link href="/members" className="mt-1 inline-block font-noto text-xs text-text underline">Change your flair in the members hub</Link>
                <button type="button" onClick={() => setReviewOpen(true)} className="mt-3 block font-noto text-xs text-muted underline">Add more time</button>
              </div>
            ) : (
              <>
                <button type="button" onClick={() => (user ? setReviewOpen(true) : router.push("/auth/signup"))} disabled={busy !== null} className="btn-gold justify-center">
                  {busy === "card" ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Crown className="h-4 w-4" /> Become Oba</>}
                </button>
                <button type="button" onClick={payCoins} disabled={busy !== null} className="btn-ghost justify-center text-sm">
                  {busy === "coins" ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Coins className="h-4 w-4" /> Pay with coins</>}
                </button>
                {user && balance < coinPrice && (
                  <Link href="/pricing#coins" className="text-center font-noto text-xs text-muted hover:text-gold hover:underline">
                    {(coinPrice - balance).toLocaleString()} more coins needed
                  </Link>
                )}
                <p className="font-noto text-[11px] text-muted">Already Platinum? Oba runs alongside it; any Platinum time you have left is kept.</p>
              </>
            )}
          </div>
        </div>
      </div>
      <PaymentReviewSheet open={reviewOpen}
        title={`Oba · ${billing === "monthly" ? "Monthly" : "Annual"}`}
        description={billing === "monthly" ? "One month of Oba: every Platinum perk, 1,000 credits and your flair." : "A year of Oba: every Platinum perk, 1,000 credits a month and your flair."}
        amountNGN={plan.priceNGN} icon="platinum" loading={busy === "card"}
        onClose={() => setReviewOpen(false)}
        onConfirm={async () => { await payCard(); setReviewOpen(false); }} />
    </section>
  );
}

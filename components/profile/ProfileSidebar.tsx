"use client";

import { obaActiveNow } from "@/lib/oba";
import MembershipBadge from "@/components/oba/MembershipBadge";
import { useEffect, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { Check, Coins, Copy, Crown, Flame, Users } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getCoinBalances } from "@/lib/coinBalances";
import { ensureReferralCode, referralLink } from "@/lib/referrals";
import { usePlatinumCredits } from "@/lib/platinumCredits";
import type { UserProfile } from "@/types";

export interface ProfileSidebarProps {
  profile: UserProfile | null;
}


/** Coin balance, membership status, reading streak and referral link. */
export default function ProfileSidebar({ profile }: ProfileSidebarProps) {
  const { user } = useAuth();
  const [copied, setCopied] = useState(false);
  const { credits } = usePlatinumCredits(user && profile?.uid === user.uid ? profile : null);
  const [referralCode, setReferralCode] = useState(profile?.referralCode);
  const isPlatinum = profile?.isPlatinum === true;
  const oba = obaActiveNow(profile);
  const untilRaw = oba ? profile?.obaUntil : profile?.platinumUntil;
  // Permanent grants (the founder's) are stored far in the future: no end date to show.
  const untilLabel = untilRaw && untilRaw < "9000" ? new Date(untilRaw).toLocaleDateString() : "";
  const streakDays = profile?.streakDays ?? [];
  const streak = streakDays.length;
  const referred = profile?.referralCount ?? profile?.referralStats?.referred.length ?? 0;

  // Missing Features sprint, Part 15 — backfills a code for any account that signed up before
  // the referral system existed (every NEW signup already gets one via SignupForm).
  useEffect(() => {
    if (!user || profile?.referralCode) return;
    ensureReferralCode(user.uid).then(setReferralCode).catch(() => {});
  }, [user, profile?.referralCode]);

  async function handleCopyReferralLink() {
    const code = referralCode ?? profile?.referralCode;
    if (!code) return;
    const url = referralLink(code);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Referral link copied!");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy the link.");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <span className="flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <Coins className="h-4 w-4 text-gold" /> Coin Wallet
        </span>
        <p className="mt-3 font-cinzel text-2xl text-gold2">{getCoinBalances(profile).purchased.toLocaleString()} <span className="font-noto text-xs text-muted">coins</span></p>
        <Link href="/pricing#coins" className="btn-gold mt-3 w-full justify-center text-sm">
          Top Up
        </Link>
      </div>

      <div
        className={`rounded-2xl border p-5 ${isPlatinum ? "border-plat/40 bg-plat/5" : "border-bg4 bg-bg2"}`}
      >
        <span className="flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <Crown className={`h-4 w-4 ${isPlatinum ? "text-plat2" : "text-muted"}`} /> Membership
        </span>
        {isPlatinum ? (
          <>
            <p className="mt-2 font-noto text-xs text-muted">
              {oba ? "You're Oba, which includes everything in Platinum" : "You're Platinum"}
              {untilLabel ? ` until ${untilLabel}` : ""}
              .
            </p>
            {credits && (
              <div className="mt-3" data-testid="profile-platinum-credits">
                <div className="flex items-baseline justify-between font-noto text-xs">
                  <span className="text-muted">Chapter credits this month</span>
                  <span className="font-semibold text-plat2">{credits.left} / {credits.allowance}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-bg4">
                  <div className="h-full rounded-full bg-gradient-to-r from-plat to-plat2" style={{ width: `${Math.round((credits.left / credits.allowance) * 100)}%` }} />
                </div>
                <p className="mt-1 font-noto text-[10px] text-muted">Resets on the 1st. Chapters you unlock stay yours.</p>
              </div>
            )}
            <MembershipBadge profile={profile} className="mt-3" />
          </>
        ) : (
          <>
            <p className="mt-2 font-noto text-xs text-muted">
              Go Platinum for zero ads, early chapters and 300 chapter credits a month.
            </p>
            <Link href="/pricing" className="btn-plat mt-3 w-full justify-center text-sm">
              Get Platinum
            </Link>
          </>
        )}
      </div>

      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <span className="flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <Flame className="h-4 w-4 text-clay2" /> Reading Streak
        </span>
        <p className="mt-1 font-noto text-xs text-muted">
          {streak} day{streak === 1 ? "" : "s"} in a row
        </p>
        <div className="mt-3 flex gap-1.5">
          {Array.from({ length: 7 }).map((_, i) => (
            <span
              key={i}
              className={`h-6 w-6 rounded-full ${i < Math.min(streak, 7) ? "bg-clay" : "bg-bg4"}`}
            />
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-bg4 bg-bg2 p-5">
        <span className="flex items-center gap-2 font-syne text-sm font-semibold text-text">
          <Users className="h-4 w-4 text-gold" /> Refer Friends
        </span>
        <p className="mt-1 font-noto text-xs text-muted">
          👥 You&apos;ve invited {referred} friend{referred === 1 ? "" : "s"} to ÍléOtaku
        </p>
        <button
          type="button"
          onClick={handleCopyReferralLink}
          disabled={!referralCode && !profile?.referralCode}
          className="btn-ghost mt-3 w-full justify-center text-sm disabled:opacity-50"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? "Copied!" : "Copy Referral Link"}
        </button>
      </div>

    </div>
  );
}

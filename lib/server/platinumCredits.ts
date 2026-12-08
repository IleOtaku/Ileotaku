/**
 * Platinum credits: each paying Platinum member gets PLATINUM_MONTHLY_CREDITS a calendar month to
 * unlock creator chapters (1 credit = 1 coin of the chapter's price). Unused credits expire with
 * the month and stay with the platform.
 *
 *   platinumCredits/{uid}_{YYYY-MM}   { uid, period, allowance, used, paidKobo }
 *
 * Creators are paid for every credit spent on their chapters, at a rate fixed per member per month:
 *   floor( CREATOR_SHARE_BPS.platinum × the member's NET Platinum revenue for the month ÷ allowance )
 * The member's revenue comes from platinumRevenue slices (lib/server/platinumPool.ts), already net
 * of VAT and the Paystack fee. Because the rate is the member's own pool divided by their full
 * allowance and rounded down, spending every credit can never pay creators more than that pool:
 * the platform keeps at least 1 − CREATOR_SHARE_BPS.platinum of every member's net fee.
 *
 * Founders and admins have complimentary Platinum: unlimited reading, no revenue, no credits.
 */
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { CREATOR_SHARE_BPS, PLATINUM_MONTHLY_CREDITS, netRevenueKobo } from "@/lib/earningsConfig";
import { perCreditKobo } from "./ledgerMath";
import { OBA_MONTHLY_CREDITS, obaActiveNow, withObaPlatinum } from "@/lib/oba";
import { PLATINUM_REVENUE } from "./platinumPool";

export const PLATINUM_CREDITS = "platinumCredits";

export function creditsDocId(uid: string, period: string): string {
  return `${uid}_${period}`;
}

/** Founder/admin Platinum: unlimited, complimentary, carries no revenue. */
export function isComplimentaryPlatinum(profile: Record<string, unknown> | undefined | null): boolean {
  return !!profile && (profile.isFounder === true || profile.isAdmin === true);
}

/** A paying member whose Platinum is active right now. */
export function hasPaidPlatinumNow(profile: Record<string, unknown> | undefined | null, nowMs = Date.now()): boolean {
  if (!profile || isComplimentaryPlatinum(profile)) return false;
  profile = withObaPlatinum(profile, nowMs); // Oba includes Platinum
  if (profile.isPlatinum !== true) return false;
  const until = typeof profile.platinumUntil === "string" ? Date.parse(profile.platinumUntil) : NaN;
  return Number.isFinite(until) && until > nowMs;
}

export interface CreditState {
  allowance: number;
  used: number;
  paidKobo: number;
}

/** This member's monthly allowance: Oba members get OBA_MONTHLY_CREDITS. */
export function monthlyAllowance(profile: Record<string, unknown> | undefined | null, nowMs = Date.now()): number {
  return obaActiveNow(profile as { obaUntil?: unknown } | null, nowMs) ? OBA_MONTHLY_CREDITS : PLATINUM_MONTHLY_CREDITS;
}

/** `tierAllowance` lifts a month's stored allowance when a member upgrades to Oba mid-month. */
export function readCredits(data: Record<string, unknown> | undefined, tierAllowance: number = PLATINUM_MONTHLY_CREDITS): CreditState {
  const n = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);
  const stored = typeof data?.allowance === "number" && Number.isSafeInteger(data.allowance) && data.allowance > 0 ? data.allowance : 0;
  return {
    allowance: Math.max(stored, tierAllowance),
    used: n(data?.used),
    paidKobo: n(data?.paidKobo),
  };
}

/** Inside a transaction (reads only): the member's net Platinum revenue recognised for `period`. */
export async function memberNetKoboInTx(tx: Transaction, db: Firestore, uid: string, period: string): Promise<number> {
  const slices = await tx.get(db.collection(PLATINUM_REVENUE).where("uid", "==", uid).where("period", "==", period));
  let net = 0;
  slices.forEach((doc) => {
    const r = doc.data();
    const gross = Number.isSafeInteger(r.amountKobo) && r.amountKobo > 0 ? (r.amountKobo as number) : 0;
    // Slices written before net values existed: estimate VAT and the standard fee.
    const sliceNet = Number.isSafeInteger(r.netKobo) && r.netKobo >= 0 ? Math.min(r.netKobo as number, gross) : netRevenueKobo(gross);
    net += sliceNet;
  });
  return net;
}

/** The most this member's credits can ever pay creators this month: their pool. A cap on every
 * credit earning, so a mid-month upgrade (which changes the rate) can never pay out more than the
 * member's own net fee × CREATOR_SHARE_BPS.platinum. */
export function memberPoolKobo(memberNetKobo: number): number {
  return Math.floor((Math.max(0, memberNetKobo) * CREATOR_SHARE_BPS.platinum) / 10000);
}

/** Creator pay per credit for this member this month. */
export function creditRateKobo(memberNetKobo: number, allowance: number): number {
  return perCreditKobo(memberNetKobo, CREATOR_SHARE_BPS.platinum, allowance);
}

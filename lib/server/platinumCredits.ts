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
  if (!profile || profile.isPlatinum !== true || isComplimentaryPlatinum(profile)) return false;
  const until = typeof profile.platinumUntil === "string" ? Date.parse(profile.platinumUntil) : NaN;
  return Number.isFinite(until) && until > nowMs;
}

export interface CreditState {
  allowance: number;
  used: number;
  paidKobo: number;
}

export function readCredits(data: Record<string, unknown> | undefined): CreditState {
  const n = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);
  return {
    allowance: typeof data?.allowance === "number" && Number.isSafeInteger(data.allowance) && data.allowance > 0 ? data.allowance : PLATINUM_MONTHLY_CREDITS,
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

/** Creator pay per credit for this member this month. */
export function creditRateKobo(memberNetKobo: number, allowance: number): number {
  return perCreditKobo(memberNetKobo, CREATOR_SHARE_BPS.platinum, allowance);
}

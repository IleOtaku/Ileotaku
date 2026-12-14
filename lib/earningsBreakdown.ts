/**
 * How each earning was worked out, for the creator's Payout tab. Built only from what the ledger
 * entry itself recorded at the moment it was earned (lib/server/ledgerMath.ts coinBreakdownRefs,
 * and the Platinum credit rate), so it always adds up to the amount actually credited. Entries
 * posted before December 2026 didn't record this and show the amount only.
 */
import type { CreatorLedgerEntry } from "@/types";

export interface CoinBreakdown {
  kind: "coins";
  /** What the buyer paid Paystack for the coins they spent, VAT and card fee included. */
  paidKobo: number;
  /** VAT and the card fee, which the platform pays over and never keeps. */
  costsKobo: number;
  /** What was left to share. */
  netKobo: number;
  sharePercent: number;
  creatorKobo: number;
  platformKobo: number;
}

export interface CreditBreakdown {
  kind: "credits";
  credits: number;
  perCreditKobo: number;
  allowance: number;
  sharePercent: number;
  creatorKobo: number;
}

const int = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

export function entryBreakdown(entry: Pick<CreatorLedgerEntry, "type" | "amountKobo" | "refs">): CoinBreakdown | CreditBreakdown | null {
  const r = entry.refs ?? {};
  const shareBps = int(r.shareBps);
  if (shareBps === null || shareBps > 10000 || entry.amountKobo <= 0) return null;
  if (entry.type === "platinum_credit") {
    const credits = int(r.credits);
    const perCreditKobo = int(r.perCreditKobo);
    const allowance = int(r.allowance);
    if (!credits || perCreditKobo === null || !allowance) return null;
    return { kind: "credits", credits, perCreditKobo, allowance, sharePercent: shareBps / 100, creatorKobo: entry.amountKobo };
  }
  const paidKobo = int(r.paidKobo);
  const netKobo = int(r.netKobo);
  if (paidKobo === null || netKobo === null || netKobo > paidKobo) return null;
  return {
    kind: "coins", paidKobo, costsKobo: paidKobo - netKobo, netKobo, sharePercent: shareBps / 100,
    creatorKobo: entry.amountKobo, platformKobo: Math.max(0, netKobo - entry.amountKobo),
  };
}

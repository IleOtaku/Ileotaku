import type { CoinTransaction } from "@/types";

export interface TransactionCoinBreakdown {
  purchased: number;
  phantom: number;
  unclassified: number;
}

/**
 * Classifies ledger coin amounts without guessing historical provenance.
 * Verified Paystack settlements carry an explicit Purchased/Phantom credit split.
 * Version-2 spends separately record total Purchased Coins spent and the priced
 * subset/cost basis eligible for cash accounting. Older entries without trusted
 * provenance remain unclassified rather than being promoted to cash-backed coins.
 */
export function getTransactionCoinBreakdown(tx: CoinTransaction): TransactionCoinBreakdown {
  const total = Number.isFinite(tx.amount) ? Math.abs(tx.amount) : 0;
  const paidCredit = tx.paidCoinsCredited;
  const phantomCredit = tx.bonusCoinsCredited;

  if (tx.serverVerified === true && (typeof paidCredit === "number" || typeof phantomCredit === "number")) {
    const purchased = Math.min(total, Math.max(0, Number(paidCredit) || 0));
    const phantom = Math.min(total - purchased, Math.max(0, Number(phantomCredit) || 0));
    return { purchased, phantom, unclassified: Math.max(0, total - purchased - phantom) };
  }

  if (tx.serverVerified === true && typeof tx.paidCoinsSpent === "number" && Number.isFinite(tx.paidCoinsSpent)) {
    const purchased = Math.min(total, Math.max(0, tx.paidCoinsSpent));
    return { purchased, phantom: total - purchased, unclassified: 0 };
  }

  if (tx.serverVerified === true && typeof tx.cashEligibleCoins === "number" && Number.isFinite(tx.cashEligibleCoins)) {
    const purchased = Math.min(total, Math.max(0, tx.cashEligibleCoins));
    return { purchased, phantom: total - purchased, unclassified: 0 };
  }

  if (tx.serverVerified === true &&
      ["roulette", "streak", "referral", "ad_reward", "sticker_pack", "sticker_sale", "profile_cover_style"].includes(tx.category ?? "")) {
    return { purchased: 0, phantom: total, unclassified: 0 };
  }

  return { purchased: 0, phantom: 0, unclassified: total };
}

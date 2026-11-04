/**
 * Accountant-dashboard queries that read platform-wide money movement (client SDK — firestore.rules
 * lets any admin read the `transactions` collection group). Creator-earnings maths lives on the
 * server in lib/earnings.ts; this file is only the revenue side.
 */
import { collectionGroup, getDocs, query, where } from "firebase/firestore";
import { db } from "./firebase";
import { COIN_TO_NGN, periodBounds, periodKeyOf } from "./earningsConfig";
import type { CoinTransaction } from "@/types";

export interface RevenueBreakdown {
  coinSalesNGN: number;
  platinumNGN: number;
  /** Verified Paystack purchases outside coin packs and Platinum (e.g. white verification). */
  otherPurchasesNGN: number;
  /** No ad network attributes revenue yet (see AdminFinanceTab) — always 0 until one is wired. */
  adsNGN: number;
  /** Coin-denominated spends, valued at COIN_TO_NGN — NOT cash received (the cash was counted when
   * the coins were bought), and only where the ledger proves the spend used Purchased Coins. */
  tipsCoinValueNGN: number;
  boostsCoinValueNGN: number;
  /** Cash actually collected via Paystack: coin packs + Platinum + other paid items + ads. */
  cashRevenueNGN: number;
}

const empty = (): RevenueBreakdown => ({
  coinSalesNGN: 0,
  platinumNGN: 0,
  otherPurchasesNGN: 0,
  adsNGN: 0,
  tipsCoinValueNGN: 0,
  boostsCoinValueNGN: 0,
  cashRevenueNGN: 0,
});

export interface MonthlyRevenue {
  thisMonth: RevenueBreakdown;
  lastMonth: RevenueBreakdown;
  percentChange: number;
}

/** One collection-group query covering last month + this month. Cash revenue and coin use are split by verified provenance. */
export async function getMonthlyRevenue(now: Date = new Date()): Promise<MonthlyRevenue> {
  const thisKey = periodKeyOf(now);
  const lastKey = periodKeyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const since = periodBounds(lastKey).start.toISOString();

  const snap = await getDocs(query(collectionGroup(db, "transactions"), where("createdAt", ">=", since)));
  const thisMonth = empty();
  const lastMonth = empty();

  const seenPaystackRefs = new Set<string>();
  snap.forEach((d) => {
    const tx = d.data() as CoinTransaction;
    const bucket = tx.createdAt.startsWith(thisKey) ? thisMonth : tx.createdAt.startsWith(lastKey) ? lastMonth : null;
    if (!bucket || tx.serverVerified !== true) return;

    // Count each verified Paystack charge once, even if an old duplicate ledger row exists.
    if (tx.type === "purchase" && typeof tx.paystackRef === "string" &&
        tx.paystackRef.trim() && typeof tx.amountNGN === "number" &&
        Number.isFinite(tx.amountNGN) && tx.amountNGN > 0) {
      if (!seenPaystackRefs.has(tx.paystackRef)) {
        seenPaystackRefs.add(tx.paystackRef);
        if (tx.category === "coins") bucket.coinSalesNGN += tx.amountNGN;
        else if (tx.category === "platinum") bucket.platinumNGN += tx.amountNGN;
        else bucket.otherPurchasesNGN += tx.amountNGN;
      }
    }

    // Coin-use estimates include only the Purchased portion proven by the ledger.
    if (tx.type === "spend" && typeof tx.cashEligibleCoins === "number" &&
        Number.isFinite(tx.cashEligibleCoins)) {
      const purchasedValue = tx.coinAccountingVersion === 2 &&
        typeof tx.cashEligibleValueNGN === "number" && Number.isFinite(tx.cashEligibleValueNGN)
        ? Math.max(0, tx.cashEligibleValueNGN)
        : Math.max(0, tx.cashEligibleCoins) * COIN_TO_NGN;
      if (tx.category === "tip") bucket.tipsCoinValueNGN += purchasedValue;
      else if (tx.category === "boost") bucket.boostsCoinValueNGN += purchasedValue;
    }
  });
  for (const b of [thisMonth, lastMonth]) b.cashRevenueNGN = b.coinSalesNGN + b.platinumNGN + b.otherPurchasesNGN + b.adsNGN;

  const percentChange =
    lastMonth.cashRevenueNGN === 0
      ? thisMonth.cashRevenueNGN > 0
        ? 100
        : 0
      : Math.round(((thisMonth.cashRevenueNGN - lastMonth.cashRevenueNGN) / lastMonth.cashRevenueNGN) * 100);

  return { thisMonth, lastMonth, percentChange };
}

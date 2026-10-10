/**
 * Aggregate only server-verified Paystack settlements, never browser-created
 * balance adjustments or reward receipts. This module is pure so tests can
 * verify timezone bucketing, duplicate references and category totals.
 */
export interface VerifiedRevenueEntry {
  amountNGN?: number;
  paystackRef?: string;
  serverVerified?: boolean;
  type?: string;
  category?: string;
  createdAt?: string;
}
export interface RevenueDay {
  date: string;
  coinsNGN: number;
  platinumNGN: number;
  otherNGN: number;
}
export interface RevenueReport {
  days: RevenueDay[];
  thisMonthNGN: number;
  lastMonthNGN: number;
  allTimeNGN: number;
  coinsNGN: number;
  platinumNGN: number;
  otherNGN: number;
  transactionCount: number;
}
export function aggregateVerifiedRevenue(items: VerifiedRevenueEntry[], today = new Date()): RevenueReport {
  const midnight = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const days = Array.from({ length: 7 }, (_, i): RevenueDay => {
    const d = new Date(midnight.getTime() - (6 - i) * 86_400_000);
    return { date: d.toISOString().slice(0, 10), coinsNGN: 0, platinumNGN: 0, otherNGN: 0 };
  });
  const dayMap = new Map(days.map(day => [day.date, day]));
  const thisMonth = midnight.toISOString().slice(0, 7);
  const lastMonthDate = new Date(Date.UTC(midnight.getUTCFullYear(), midnight.getUTCMonth() - 1, 1));
  const lastMonth = lastMonthDate.toISOString().slice(0, 7);
  let thisMonthNGN = 0, lastMonthNGN = 0, allTimeNGN = 0;
  let coinsNGN = 0, platinumNGN = 0, otherNGN = 0, transactionCount = 0;
  const refs = new Set<string>();
  for (const tx of items) {
    if (tx.serverVerified !== true || tx.type !== "purchase" ||
        typeof tx.paystackRef !== "string" || !tx.paystackRef.trim() ||
        typeof tx.amountNGN !== "number" || !Number.isFinite(tx.amountNGN) || tx.amountNGN <= 0 ||
        typeof tx.createdAt !== "string" || Number.isNaN(Date.parse(tx.createdAt))) continue;
    // A Paystack reference is a unique charge; duplicate ledgers must not
    // inflate the platform gross-revenue figure.
    if (refs.has(tx.paystackRef)) continue;
    refs.add(tx.paystackRef);
    const date = tx.createdAt.slice(0, 10), month = date.slice(0, 7);
    const amount = tx.amountNGN;
    allTimeNGN += amount;
    transactionCount++;
    if (month === thisMonth) thisMonthNGN += amount;
    if (month === lastMonth) lastMonthNGN += amount;
    const category = tx.category === "coins" ? "coinsNGN" : tx.category === "platinum" ? "platinumNGN" : "otherNGN";
    if (category === "coinsNGN") coinsNGN += amount;
    else if (category === "platinumNGN") platinumNGN += amount;
    else otherNGN += amount;
    const row = dayMap.get(date);
    if (row) row[category] += amount;
  }
  return { days, thisMonthNGN, lastMonthNGN, allTimeNGN, coinsNGN, platinumNGN, otherNGN, transactionCount };
}

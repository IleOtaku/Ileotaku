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
  /** Money given back (processed refunds and lost card disputes), already taken off every figure. */
  refundedNGN: number;
  refundedCount: number;
}
/**
 * Revenue net of refunds: `refundsNGN` maps a Paystack reference to what was given back for it,
 * which is taken off that payment (on the payment's own day, so the chart and the month totals
 * drop with it). A fully refunded payment counts as nothing.
 */
export function aggregateVerifiedRevenue(
  items: VerifiedRevenueEntry[],
  today = new Date(),
  refundsNGN: ReadonlyMap<string, number> = new Map(),
): RevenueReport {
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
  let coinsNGN = 0, platinumNGN = 0, otherNGN = 0, transactionCount = 0, refundedNGN = 0, refundedCount = 0;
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
    const given = Math.min(tx.amountNGN, Math.max(0, refundsNGN.get(tx.paystackRef) ?? 0));
    if (given > 0) { refundedNGN += given; refundedCount++; }
    const amount = Math.round((tx.amountNGN - given) * 100) / 100;
    if (amount <= 0) continue;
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
  return { days, thisMonthNGN, lastMonthNGN, allTimeNGN, coinsNGN, platinumNGN, otherNGN, transactionCount, refundedNGN, refundedCount };
}

/** Reference → naira given back, from processed refund records and lost disputes. */
export function refundsByReference(
  refunds: Array<{ transactionReference?: unknown; amountKobo?: unknown; status?: unknown }>,
  lostDisputes: Array<{ transactionReference?: unknown; amountKobo?: unknown }> = [],
): Map<string, number> {
  const out = new Map<string, number>();
  const add = (ref: unknown, kobo: unknown) => {
    if (typeof ref !== "string" || !ref || typeof kobo !== "number" || !Number.isFinite(kobo) || kobo <= 0) return;
    out.set(ref, (out.get(ref) ?? 0) + kobo / 100);
  };
  for (const r of refunds) if (r.status === "processed") add(r.transactionReference, r.amountKobo);
  for (const d of lostDisputes) add(d.transactionReference, d.amountKobo);
  return out;
}

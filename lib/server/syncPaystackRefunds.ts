import "server-only";
import { handlePaystackRefundEvent } from "@/lib/server/handlePaystackRefund";

const API = "https://api.paystack.co";
const PAGE_SIZE = 100;
const MAX_PAGES = 5;

type RefundItem = {
  id?: number | string;
  status?: string;
  amount?: number | string;
  currency?: string;
  transaction?: number | string | { id?: number | string; reference?: string } | null;
  transaction_reference?: string;
  refund_reference?: string | null;
};

export type RefundSyncResult = {
  checked: number;
  recorded: number;
  unmatched: number;
};

/**
 * Admin-triggered ("Check Paystack" in Payment issues): reads the refunds Paystack has on
 * record and feeds each through the same idempotent handler the webhook uses. Covers a refund
 * whose webhook never arrived (wrong URL, an outage, a refund made before the webhook was set
 * up). Paystack's API is free to call; nothing here runs on a schedule.
 */
export async function syncPaystackRefunds(opts: {
  secret: string;
  days?: number;
  fetchImpl?: typeof fetch;
}): Promise<RefundSyncResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const from = new Date(Date.now() - (opts.days ?? 180) * 86_400_000).toISOString();
  const headers = { Authorization: `Bearer ${opts.secret}` };
  const references = new Map<string, string | null>();

  async function get(path: string): Promise<Record<string, unknown>> {
    const res = await fetchImpl(API + path, { headers, cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || body.status === false) {
      const message = typeof body.message === "string" ? body.message : `HTTP ${res.status}`;
      throw new Error(`Paystack refused the request (${message}).`);
    }
    return body;
  }

  async function referenceFor(item: RefundItem): Promise<string | null> {
    if (typeof item.transaction_reference === "string" && item.transaction_reference) return item.transaction_reference;
    const tx = item.transaction;
    if (tx && typeof tx === "object") {
      if (typeof tx.reference === "string" && tx.reference) return tx.reference;
      if (tx.id == null) return null;
    }
    const txId = tx && typeof tx === "object" ? tx.id : tx;
    if (txId == null || !/^\d{1,20}$/.test(String(txId))) return null;
    const key = String(txId);
    if (!references.has(key)) {
      const body = await get(`/transaction/${key}`);
      const data = (body.data ?? {}) as { reference?: unknown };
      references.set(key, typeof data.reference === "string" ? data.reference : null);
    }
    return references.get(key) ?? null;
  }

  const result: RefundSyncResult = { checked: 0, recorded: 0, unmatched: 0 };
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await get(`/refund?perPage=${PAGE_SIZE}&page=${page}&from=${encodeURIComponent(from)}`);
    const items = Array.isArray(body.data) ? (body.data as RefundItem[]) : [];
    for (const item of items) {
      result.checked++;
      const reference = await referenceFor(item);
      if (!reference) { result.unmatched++; continue; }
      const outcome = await handlePaystackRefundEvent({
        id: item.id,
        status: typeof item.status === "string" ? item.status : undefined,
        transaction_reference: reference,
        refund_reference: item.refund_reference ?? null,
        amount: item.amount,
        currency: item.currency,
      });
      if (outcome.recorded) result.recorded++;
    }
    if (items.length < PAGE_SIZE) break;
  }
  return result;
}

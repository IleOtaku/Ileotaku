/**
 * Client data layer for the creator ledger and payout runs. Money never moves from here and no
 * amount is ever written from the browser: every action is a call to a server route that reads
 * creator balances itself (lib/server/payoutRuns.ts, creatorLedger.ts, ledgerAdjustments.ts).
 */
import type { User } from "firebase/auth";
import { collection, doc, getDoc, limit, onSnapshot, orderBy, query, type Unsubscribe } from "firebase/firestore";
import { db } from "./firebase";
import type {
  CreatorBalanceDoc, CreatorLedgerEntry, LedgerAdjustment, LegacyPayoutRun, PayoutDetails, PayoutLine, PayoutLineStatus,
  PayoutRun, PayoutRunStatus,
} from "@/types";

/** Authenticated call to one of our own API routes. */
export async function callApi<T = Record<string, unknown>>(
  user: User,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown } = {}
): Promise<T> {
  const idToken = await user.getIdToken();
  const res = await fetch(path, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${idToken}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as T & { success?: boolean; message?: string };
  if (!res.ok || data.success === false) throw new Error(data.message ?? "Request failed. Please try again.");
  return data;
}

/* ---------------------------- Status presentation ---------------------------- */

export const RUN_STATUS_STYLE: Record<PayoutRunStatus, { label: string; className: string }> = {
  preparing: { label: "Preparing", className: "bg-bg4 text-muted" },
  pending_approval: { label: "Awaiting approval", className: "bg-gold/15 text-gold" },
  rejected: { label: "Rejected", className: "bg-clay/20 text-clay2" },
  cancelled: { label: "Cancelled", className: "bg-bg4 text-muted" },
  sending: { label: "Sending", className: "bg-plat/15 text-plat" },
  processing: { label: "In transfer", className: "bg-plat/15 text-plat" },
  completed: { label: "Completed", className: "bg-green/20 text-green2" },
  completed_with_failures: { label: "Completed — some failed", className: "bg-red-500/15 text-red-400" },
};

export const LINE_STATUS_STYLE: Record<PayoutLineStatus, { label: string; className: string }> = {
  reserved: { label: "Reserved", className: "bg-gold/15 text-gold" },
  released: { label: "Released", className: "bg-bg4 text-muted" },
  processing: { label: "In transfer", className: "bg-plat/15 text-plat" },
  paid: { label: "Paid", className: "bg-green/20 text-green2" },
  failed: { label: "Failed — owed again", className: "bg-red-500/15 text-red-400" },
  reversed: { label: "Reversed — owed again", className: "bg-red-500/15 text-red-400" },
};

export const ENTRY_LABEL: Record<CreatorLedgerEntry["type"], string> = {
  chapter_unlock: "Chapter unlock",
  episode_unlock: "Episode unlock",
  tip: "Tip",
  gift: "Gift",
  sticker_sale: "Sticker pack sale",
  flair_pack_sale: "Flair pack sale",
  platinum_pool: "Platinum reads (before credits)",
  platinum_credit: "Platinum credits",
  adjustment: "Adjustment",
  clawback: "Correction",
  payout: "Payout sent",
  payout_returned: "Payout returned",
  payout_direct: "Payout",
};

/* ---------------------------- Payout runs ---------------------------- */

export function subscribeToPayoutRuns(callback: (runs: PayoutRun[]) => void, take = 30): Unsubscribe {
  return onSnapshot(
    query(collection(db, "payoutRuns"), orderBy("preparedAt", "desc"), limit(take)),
    (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PayoutRun)),
    () => callback([])
  );
}

export function subscribeToLegacyPayoutRuns(callback: (runs: LegacyPayoutRun[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "payouts"), orderBy("period", "desc")),
    (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LegacyPayoutRun)),
    () => callback([])
  );
}

export type PayoutAction = "prepare" | "cancel" | "reject" | "send" | "reconcile";

export function payoutAction(user: User, action: PayoutAction, runId?: string, note?: string) {
  return callApi<{ run: PayoutRun }>(user, "/api/admin/payout-runs", { method: "POST", body: { action, runId, note } });
}

export function getPayoutSettings(user: User) {
  return callApi<{ runs: PayoutRun[]; payoutsEnabled: boolean; minimumPayoutKobo: number }>(user, "/api/admin/payout-runs");
}

export interface PayoutSwitchInfo {
  enabled: boolean;
  forcedOff: boolean;
  switchOn: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
  note: string | null;
  confirmPhrase: string;
  history: { id: string; enabled: boolean; at: string; byName: string; note: string | null }[];
}

export function getPayoutSwitch(user: User) {
  return callApi<PayoutSwitchInfo>(user, "/api/admin/payout-switch");
}

/** Super Admin only. Turning on needs a reason and the typed confirmation phrase. */
export function setPayoutSwitch(user: User, enabled: boolean, note: string, confirm: string) {
  return callApi<PayoutSwitchInfo>(user, "/api/admin/payout-switch", { method: "POST", body: { enabled, note, confirm } });
}

export function liveLines(run: PayoutRun): PayoutLine[] {
  return run.lines.filter((l) => l.status !== "released");
}

/* ---------------------------- Ledger (finance side) ---------------------------- */

export interface BalanceRow extends CreatorBalanceDoc {
  displayName: string;
  handle: string | null;
  photoURL: string | null;
}

export function getCreatorBalances(user: User) {
  return callApi<{ balances: BalanceRow[] }>(user, "/api/admin/ledger");
}

export function getCreatorLedger(user: User, uid: string) {
  return callApi<{
    creator: { uid: string; displayName: string; handle: string | null };
    balance: CreatorBalanceDoc;
    bank: { bankName: string; accountLast4: string; accountName: string; hold: string | null } | null;
    entries: CreatorLedgerEntry[];
  }>(user, `/api/admin/ledger?uid=${encodeURIComponent(uid)}`);
}

export function getAdjustments(user: User) {
  return callApi<{ adjustments: LedgerAdjustment[] }>(user, "/api/admin/ledger-adjustments");
}

export function proposeAdjustment(user: User, uid: string, amountKobo: number, reason: string) {
  return callApi<{ adjustment: LedgerAdjustment }>(user, "/api/admin/ledger-adjustments", { method: "POST", body: { action: "propose", uid, amountKobo, reason } });
}

export function decideAdjustment(user: User, id: string, approve: boolean, note?: string) {
  return callApi<{ adjustment: LedgerAdjustment }>(user, "/api/admin/ledger-adjustments", { method: "POST", body: { action: approve ? "approve" : "reject", id, note } });
}

/* ---------------------------- Creator side ---------------------------- */

export interface MyEarnings {
  period: string;
  balance: CreatorBalanceDoc;
  summary: { chapterUnlockKobo: number; tipKobo: number; giftKobo?: number; stickerKobo: number; packKobo?: number; platinumKobo: number; adjustmentKobo: number; totalKobo: number };
  /** Platinum credits members spent on this creator's chapters in the period. */
  platinumCredits: number;
  /** Days earnings wait before they can be paid out. */
  holdDays: number;
  /** When the next pending earning becomes payable, if any. */
  nextAvailableAt: string | null;
  recentEntries: CreatorLedgerEntry[];
  minimumPayoutKobo: number;
  payoutHold: string | null;
  payoutsEnabled: boolean;
  earnings: { totalNetNGN: number };
}

export function getMyEarnings(user: User, period?: string) {
  return callApi<MyEarnings>(user, `/api/creator/earnings${period ? `?period=${encodeURIComponent(period)}` : ""}`);
}

export async function getMyPayoutDetails(uid: string): Promise<PayoutDetails | null> {
  const snap = await getDoc(doc(db, "users", uid, "payoutDetails", "bank"));
  return snap.exists() ? (snap.data() as PayoutDetails) : null;
}

/**
 * The creator ledger — the single source of truth for what ÍléOtaku owes each creator.
 *
 *   creatorBalances/{uid}                       running balance (integer kobo)
 *   creatorBalances/{uid}/ledgerEntries/{id}    append-only entries; never updated or deleted
 *
 * Every earning is posted at the moment it happens, inside the same Firestore transaction as the
 * reader's coin spend, so an unlock can never exist without its creator earning (or vice versa).
 * Earnings land in `pendingKobo` and only become payable (`availableKobo`) EARNINGS_HOLD_DAYS later
 * (matureCreatorEarnings), so a refund or card dispute is caught before money leaves. Payout runs
 * reserve money from `availableKobo`, and the balance always satisfies
 *   Σ ledgerEntries.amountKobo == availableKobo + reservedKobo + pendingKobo
 * Clients may read their own balance and entries (firestore.rules); only the Admin SDK writes.
 */
import { FieldValue, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import { EARNINGS_HOLD_MS } from "@/lib/earningsConfig";
import { monetizationActive, type MonetizationSubject } from "@/lib/monetization";
import { balanceDeltas, assertKobo, maturityDeltas, EARNING_TYPES, type LedgerEntryType } from "./ledgerMath";

export const CREATOR_BALANCES = "creatorBalances";
export const LEDGER_ENTRIES = "ledgerEntries";

export interface LedgerEntryInput {
  uid: string;
  /** Deterministic where a retry could repeat the event (e.g. `platinum_2026-10`), so the
   * Firestore create() precondition makes posting idempotent. */
  entryId: string;
  type: LedgerEntryType;
  amountKobo: number;
  /** "YYYY-MM" the money is attributed to. */
  period: string;
  description: string;
  refs?: Record<string, string | number | boolean | null>;
  actorUid?: string;
  createdAt?: string;
  /** Earnings are held for EARNINGS_HOLD_DAYS by default; pass false only for money that was
   * already payable (e.g. migrating balances). Non-earning entries are never held. */
  held?: boolean;
}

export interface CreatorBalance {
  uid: string;
  availableKobo: number;
  reservedKobo: number;
  /** Earned but still inside the hold period. */
  pendingKobo: number;
  lifetimeEarnedKobo: number;
  lifetimePaidOutKobo: number;
  updatedAt?: string;
}

/** Who can accrue cash earnings. Account holds (bans, revoked creator access) block PAYOUTS,
 * not accrual, so a resolved review never loses a creator's money. */
/** Can this account earn money right now? Pass the profile through withMonetizationRecord() /
 * profileWithMonetization() first: creators earn only once monetisation is on (lib/monetization.ts). */
export function earnsMoney(u: Record<string, unknown> | null | undefined): boolean {
  return monetizationActive(u as MonetizationSubject | null | undefined);
}

/** Reasons a creator who is owed money must not be paid right now. */
export function payoutHoldReason(u: Record<string, unknown> | null | undefined): string | null {
  if (!u) return "Account not found";
  if (u.isBanned === true) return "Account is suspended";
  if (u.creatorAccessRevoked === true) return "Creator access is under review";
  const hold = u.antiCheatHold as { caseId?: unknown } | null | undefined;
  if (hold && typeof hold.caseId === "string" && hold.caseId) return "Account is on hold for review";
  return null;
}

export function balanceRef(db: Firestore, uid: string): DocumentReference {
  return db.collection(CREATOR_BALANCES).doc(uid);
}

export function entryRef(db: Firestore, uid: string, entryId: string): DocumentReference {
  if (!/^[A-Za-z0-9_.:-]{1,200}$/.test(entryId)) throw new Error("INVALID_LEDGER_ENTRY_ID");
  return balanceRef(db, uid).collection(LEDGER_ENTRIES).doc(entryId);
}

export function readBalance(uid: string, data: Record<string, unknown> | undefined): CreatorBalance {
  const n = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) ? v : 0);
  return {
    uid,
    availableKobo: n(data?.availableKobo),
    reservedKobo: n(data?.reservedKobo),
    pendingKobo: n(data?.pendingKobo),
    lifetimeEarnedKobo: n(data?.lifetimeEarnedKobo),
    lifetimePaidOutKobo: n(data?.lifetimePaidOutKobo),
    ...(typeof data?.updatedAt === "string" ? { updatedAt: data.updatedAt } : {}),
  };
}

function isHeld(input: LedgerEntryInput): boolean {
  return EARNING_TYPES.includes(input.type) && input.held !== false;
}

function entryDocument(input: LedgerEntryInput, now: string) {
  assertKobo(input.amountKobo);
  const createdAt = input.createdAt ?? now;
  return {
    ...(isHeld(input) ? { pending: true, maturesAt: new Date(Date.parse(createdAt) + EARNINGS_HOLD_MS).toISOString() } : {}),
    uid: input.uid,
    type: input.type,
    amountKobo: input.amountKobo,
    period: input.period,
    description: input.description.slice(0, 300),
    refs: input.refs ?? {},
    ...(input.actorUid ? { actorUid: input.actorUid } : {}),
    createdAt: input.createdAt ?? now,
  };
}

/** Earning types that belong to one work, so each work card can show what it has earned. */
const WORK_ATTRIBUTED_TYPES = new Set<LedgerEntryType>(["chapter_unlock", "episode_unlock", "platinum_credit", "tip", "gift", "clawback"]);

function workEarnedPatch(input: LedgerEntryInput) {
  const workId = input.refs?.workId;
  if (!WORK_ATTRIBUTED_TYPES.has(input.type) || typeof workId !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(workId)) return {};
  return { workEarnedKobo: { [workId]: FieldValue.increment(input.amountKobo) } };
}

/** What each work has earned the creator from unlocks and tips (net of clawbacks), in kobo.
 * Platinum pool shares are per creator per month and aren't split by work. */
export function readWorkEarnings(data: Record<string, unknown> | undefined): Record<string, number> {
  const raw = data?.workEarnedKobo;
  const out: Record<string, number> = {};
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === "number" && Number.isSafeInteger(v)) out[k] = v;
  }
  return out;
}

function balancePatch(uid: string, input: LedgerEntryInput, now: string) {
  const d = balanceDeltas(input.type, input.amountKobo, isHeld(input));
  return {
    ...workEarnedPatch(input),
    uid,
    availableKobo: FieldValue.increment(d.availableKobo),
    reservedKobo: FieldValue.increment(d.reservedKobo),
    pendingKobo: FieldValue.increment(d.pendingKobo),
    lifetimeEarnedKobo: FieldValue.increment(d.lifetimeEarnedKobo),
    lifetimePaidOutKobo: FieldValue.increment(d.lifetimePaidOutKobo),
    updatedAt: now,
    lastEntryAt: now,
  };
}

/** Post inside an existing transaction (after all of that transaction's reads). Uses increments,
 * so the balance document never needs to be read and unlocks don't contend on it. */
export function postEntryInTransaction(tx: Transaction, db: Firestore, input: LedgerEntryInput): void {
  const now = new Date().toISOString();
  tx.create(entryRef(db, input.uid, input.entryId), entryDocument(input, now));
  tx.set(balanceRef(db, input.uid), balancePatch(input.uid, input, now), { merge: true });
}

function isAlreadyExists(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown };
  return e?.code === 6 || e?.code === "already-exists" || (typeof e?.message === "string" && e.message.includes("ALREADY_EXISTS"));
}

/** Post exactly once outside a transaction. Returns false when the entry already existed — the
 * batch is atomic, so the balance is never incremented twice for the same entry id. */
export async function postEntryOnce(db: Firestore, input: LedgerEntryInput): Promise<boolean> {
  const now = new Date().toISOString();
  const batch = db.batch();
  batch.create(entryRef(db, input.uid, input.entryId), entryDocument(input, now));
  batch.set(balanceRef(db, input.uid), balancePatch(input.uid, input, now), { merge: true });
  try {
    await batch.commit();
    return true;
  } catch (error) {
    if (isAlreadyExists(error)) return false;
    throw error;
  }
}

/** Patches for moving money between available and reserved (no ledger entry: the money is still
 * owed to the creator, it is just earmarked for one payout run). */
export function reservationPatch(amountKobo: number, direction: "reserve" | "release") {
  assertKobo(amountKobo);
  const sign = direction === "reserve" ? 1 : -1;
  return {
    availableKobo: FieldValue.increment(-sign * amountKobo),
    reservedKobo: FieldValue.increment(sign * amountKobo),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Moves every earning whose hold period has ended from pending to available. Pass `uid` to settle
 * one creator (their earnings page), or omit it to settle everyone (before a payout run). Each
 * creator is updated in one transaction that re-checks every entry, so running this twice, or two
 * copies at once, can never move the same money twice. Returns the total matured, in kobo.
 */
export async function matureCreatorEarnings(db: Firestore, options: { uid?: string; nowMs?: number; limit?: number } = {}): Promise<number> {
  const nowIso = new Date(options.nowMs ?? Date.now()).toISOString();
  const base = options.uid
    ? balanceRef(db, options.uid).collection(LEDGER_ENTRIES)
    : db.collectionGroup(LEDGER_ENTRIES);
  const due = await base.where("pending", "==", true).where("maturesAt", "<=", nowIso).limit(options.limit ?? 2000).get();
  const byUid = new Map<string, DocumentReference[]>();
  due.forEach((doc) => {
    const uid = doc.ref.parent.parent?.id;
    if (!uid) return;
    byUid.set(uid, [...(byUid.get(uid) ?? []), doc.ref]);
  });
  let total = 0;
  for (const [uid, refs] of byUid) {
    // Firestore transactions are limited to 500 writes: settle in chunks.
    for (let i = 0; i < refs.length; i += 400) {
      const chunk = refs.slice(i, i + 400);
      total += await db.runTransaction(async (tx) => {
        const snaps = await Promise.all(chunk.map((ref) => tx.get(ref)));
        let sum = 0;
        for (const snap of snaps) {
          const e = snap.data();
          if (!e || e.pending !== true || typeof e.maturesAt !== "string" || e.maturesAt > nowIso) continue;
          const amount = Number.isSafeInteger(e.amountKobo) && e.amountKobo > 0 ? (e.amountKobo as number) : 0;
          tx.update(snap.ref, { pending: false, maturedAt: nowIso });
          sum += amount;
        }
        if (sum > 0) {
          const d = maturityDeltas(sum);
          tx.set(balanceRef(db, uid), {
            availableKobo: FieldValue.increment(d.availableKobo),
            pendingKobo: FieldValue.increment(d.pendingKobo),
            updatedAt: nowIso,
          }, { merge: true });
        }
        return sum;
      });
    }
  }
  return total;
}

/** When the creator's next pending earning becomes payable, or null if nothing is pending. */
export async function nextMaturity(db: Firestore, uid: string): Promise<string | null> {
  const snap = await balanceRef(db, uid).collection(LEDGER_ENTRIES)
    .where("pending", "==", true).orderBy("maturesAt", "asc").limit(1).get();
  const at = snap.docs[0]?.data().maturesAt;
  return typeof at === "string" ? at : null;
}

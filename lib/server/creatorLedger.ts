/**
 * The creator ledger — the single source of truth for what ÍléOtaku owes each creator.
 *
 *   creatorBalances/{uid}                       running balance (integer kobo)
 *   creatorBalances/{uid}/ledgerEntries/{id}    append-only entries; never updated or deleted
 *
 * Every earning is posted at the moment it happens, inside the same Firestore transaction as the
 * reader's coin spend, so an unlock can never exist without its creator earning (or vice versa).
 * Payout runs reserve money from `availableKobo`, and the balance always satisfies
 *   Σ ledgerEntries.amountKobo == availableKobo + reservedKobo
 * Clients may read their own balance and entries (firestore.rules); only the Admin SDK writes.
 */
import { FieldValue, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import { balanceDeltas, assertKobo, type LedgerEntryType } from "./ledgerMath";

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
}

export interface CreatorBalance {
  uid: string;
  availableKobo: number;
  reservedKobo: number;
  lifetimeEarnedKobo: number;
  lifetimePaidOutKobo: number;
  updatedAt?: string;
}

/** Who can accrue cash earnings. Account holds (bans, revoked creator access) block PAYOUTS,
 * not accrual, so a resolved review never loses a creator's money. */
export function earnsMoney(u: Record<string, unknown> | null | undefined): boolean {
  return !!u && (u.isFounder === true || u.isAdmin === true || u.isCreator === true || u.isPublisher === true);
}

/** Reasons a creator who is owed money must not be paid right now. */
export function payoutHoldReason(u: Record<string, unknown> | null | undefined): string | null {
  if (!u) return "Account not found";
  if (u.isBanned === true) return "Account is suspended";
  if (u.creatorAccessRevoked === true) return "Creator access is under review";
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
    lifetimeEarnedKobo: n(data?.lifetimeEarnedKobo),
    lifetimePaidOutKobo: n(data?.lifetimePaidOutKobo),
    ...(typeof data?.updatedAt === "string" ? { updatedAt: data.updatedAt } : {}),
  };
}

function entryDocument(input: LedgerEntryInput, now: string) {
  assertKobo(input.amountKobo);
  return {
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
const WORK_ATTRIBUTED_TYPES = new Set<LedgerEntryType>(["chapter_unlock", "tip", "clawback"]);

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
  const d = balanceDeltas(input.type, input.amountKobo);
  return {
    ...workEarnedPatch(input),
    uid,
    availableKobo: FieldValue.increment(d.availableKobo),
    reservedKobo: FieldValue.increment(d.reservedKobo),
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

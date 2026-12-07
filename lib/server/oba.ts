import type { Firestore, Transaction } from "firebase-admin/firestore";
import { addMonthsClamped } from "./ledgerMath";

/** Oba's paid-through window: a renewal stacks on remaining Oba time, otherwise starts now. */
export function obaWindow(profile: Record<string, unknown>, months: number, now = new Date()): { start: Date; end: Date } {
  const current = typeof profile.obaUntil === "string" ? Date.parse(profile.obaUntil) : NaN;
  const start = Number.isFinite(current) && current > now.getTime() ? new Date(current) : now;
  return { start, end: addMonthsClamped(start, months) };
}

/**
 * Inside a settlement transaction (after all reads): grant Oba for `window`. Oba includes
 * Platinum, so platinumUntil is extended to at least the Oba end (never shortened), and the
 * public flair record (lib/oba.ts) is switched on so names and avatars start glowing.
 */
export function grantObaInTx(
  tx: Transaction,
  db: Firestore,
  uid: string,
  profile: Record<string, unknown>,
  tier: string,
  window: { start: Date; end: Date },
): Record<string, unknown> {
  const platinumUntil = typeof profile.platinumUntil === "string" ? Date.parse(profile.platinumUntil) : NaN;
  const end = window.end.toISOString();
  const patch: Record<string, unknown> = {
    isPlatinum: true,
    platinumTier: tier,
    obaUntil: end,
    platinumUntil: Number.isFinite(platinumUntil) && platinumUntil > window.end.getTime() ? profile.platinumUntil : end,
  };
  tx.set(db.collection("flair").doc(uid), {
    uid,
    until: end,
    ...(typeof profile.displayName === "string" ? { displayName: profile.displayName } : {}),
    updatedAt: new Date().toISOString(),
  }, { merge: true });
  return patch;
}

/**
 * Creator payout runs — built, frozen, and sent entirely on the server.
 *
 * Lifecycle:
 *   prepare (Accountant or Super Admin)
 *     → every creator with availableKobo ≥ MIN_PAYOUT_KOBO, a verified bank account and no account
 *       hold gets a line; that exact amount is RESERVED on their balance (available → reserved) in a
 *       transaction, so no other run can pay the same money. Everything else stays owed and rolls over.
 *   reject / cancel → reservations released back to available.
 *   send (a Super Admin who did NOT prepare the run; CREATOR_PAYOUTS_ENABLED must be "true")
 *     → bank details re-read, Paystack balance checked against total + transfer fees, then per
 *       chunk: write-ahead (line → processing, `payout` ledger entry, transfer lookup) and only then
 *       the Paystack bulk transfer call.
 *   Paystack webhook / "Check status" → applyTransferOutcome(): paid, or failed/reversed — which
 *     posts `payout_returned` so the money is owed again and rolls into the next run.
 *
 * Nothing here trusts amounts from a browser: amounts come only from creator balances.
 */
import { createHash, randomBytes } from "crypto";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { MIN_PAYOUT_KOBO, formatKobo, paystackTransferFeeKobo, periodKeyOf, recentPeriods } from "@/lib/earningsConfig";
import type { PayoutHold, PayoutLine, PayoutLineStatus, PayoutRun, PayoutRunStatus } from "@/types";
import { balanceRef, entryRef, matureCreatorEarnings, payoutHoldReason, postEntryInTransaction, readBalance, reservationPatch, CREATOR_BALANCES } from "./creatorLedger";
import { HttpError } from "./firebaseAdmin";
import { notifyUser } from "./payoutHelpers";
import { paystack } from "./paystackServer";
import { PLATINUM_POOL_CLOSES, closableAt, closePlatinumPeriod } from "./platinumPool";

export const PAYOUT_RUNS = "payoutRuns";
const BULK_LIMIT = 100;
const STALE_SENDING_MS = 10 * 60 * 1000;
const OPEN_STATUSES: PayoutRunStatus[] = ["preparing", "pending_approval", "sending"];
/** After a creator CHANGES their bank account, payouts wait this long (account-takeover defence). */
export const BANK_CHANGE_HOLD_MS = 72 * 60 * 60 * 1000;

/** Why a bank record can't receive a payout right now, or null if it can. */
export function bankHoldReason(bank: Record<string, unknown> | undefined, nowMs = Date.now()): string | null {
  if (!bank || bank.verified !== true || typeof bank.recipientCode !== "string" || !bank.recipientCode) return "No verified bank account";
  const changedAt = typeof bank.changedAt === "string" ? Date.parse(bank.changedAt) : NaN;
  if (Number.isFinite(changedAt) && nowMs - changedAt < BANK_CHANGE_HOLD_MS) return "Bank account changed in the last 72 hours";
  return null;
}

export interface Actor { uid: string; displayName?: string; isSuperAdmin: boolean; isAccountant: boolean }

export function payoutsEnabled(): boolean {
  return process.env.CREATOR_PAYOUTS_ENABLED === "true";
}

/** Deterministic per (run, creator): Paystack refuses a reference it has already seen, so a retried
 * send can never create a second transfer. 16–50 lowercase alphanumeric/underscore/dash chars. */
export function transferReference(runId: string, uid: string): string {
  return "pyt_" + createHash("sha1").update(`${runId}:${uid}`).digest("hex").slice(0, 32);
}

export function deriveRunStatus(lines: PayoutLine[], current: PayoutRunStatus): PayoutRunStatus {
  const live = lines.filter((l) => l.status !== "released");
  if (live.length === 0) return lines.length > 0 ? "cancelled" : current;
  if (live.some((l) => l.status === "reserved")) return current;
  if (live.some((l) => l.status === "processing")) return "processing";
  if (live.some((l) => l.status === "failed" || l.status === "reversed")) return "completed_with_failures";
  return "completed";
}

function summarize(lines: PayoutLine[]) {
  const live = lines.filter((l) => l.status !== "released");
  return {
    totalKobo: live.reduce((s, l) => s + l.amountKobo, 0),
    creatorCount: live.length,
    estimatedFeesKobo: live.reduce((s, l) => s + paystackTransferFeeKobo(l.amountKobo), 0),
  };
}

function newRunId(now: Date): string {
  return `run_${now.toISOString().replace(/\D/g, "").slice(0, 14)}_${randomBytes(3).toString("hex")}`;
}

async function loadRun(db: Firestore, runId: string): Promise<PayoutRun> {
  if (!/^run_[A-Za-z0-9_]{1,60}$/.test(runId)) throw new HttpError(400, "Unknown payout run.");
  const snap = await db.collection(PAYOUT_RUNS).doc(runId).get();
  if (!snap.exists) throw new HttpError(404, "Payout run not found.");
  return { id: snap.id, ...snap.data() } as PayoutRun;
}

async function notifySuperAdmins(db: Firestore, title: string, body: string) {
  try {
    const admins = await db.collection("users").where("isAdmin", "==", true).get();
    await Promise.all(admins.docs
      .filter((d) => { const t = d.data().adminType; return t === undefined || t === "super"; })
      .map((d) => notifyUser(db, d.id, title, body, "/admin")));
  } catch {
    // Best-effort.
  }
}

/** Close any finished, not-yet-closed Platinum months (last three) so their pool shares are in
 * balances before money is reserved. Problems become run warnings, never a blocked payout. */
async function closeDuePlatinumMonths(db: Firestore, actorUid: string, nowMs: number): Promise<string[]> {
  const warnings: string[] = [];
  for (const period of recentPeriods(4, new Date(nowMs)).slice(1)) {
    if (nowMs < closableAt(period)) continue;
    const close = (await db.collection(PLATINUM_POOL_CLOSES).doc(period).get()).data();
    if (close?.status === "closed") continue;
    const hasRevenue = !(await db.collection("platinumRevenue").where("period", "==", period).limit(1).get()).empty;
    if (!hasRevenue) continue;
    try {
      await closePlatinumPeriod(db, period, actorUid, nowMs);
    } catch (error) {
      warnings.push(`Platinum ${period} could not be closed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }
  return warnings;
}

export async function prepareRun(db: Firestore, actor: Actor, notes = ""): Promise<PayoutRun> {
  const open = await db.collection(PAYOUT_RUNS).where("status", "in", OPEN_STATUSES).limit(1).get();
  if (!open.empty) throw new HttpError(409, "Another payout run is still open. Send, reject or cancel it first.");

  const now = new Date();
  const warnings = await closeDuePlatinumMonths(db, actor.uid, now.getTime());
  // Earnings past their hold period become payable before anything is reserved. Only matured
  // money is ever in availableKobo, so nothing still inside the hold can be paid out.
  try {
    await matureCreatorEarnings(db, { nowMs: now.getTime() });
  } catch (error) {
    warnings.push(`Matured earnings could not all be released: ${error instanceof Error ? error.message : "unknown error"}`);
  }
  const runId = newRunId(now);
  const runRef = db.collection(PAYOUT_RUNS).doc(runId);
  const base = {
    status: "preparing" as PayoutRunStatus,
    preparedBy: actor.uid,
    ...(actor.displayName ? { preparedByName: actor.displayName } : {}),
    preparedAt: now.toISOString(),
    notes: notes.slice(0, 1000),
    lines: [] as PayoutLine[],
    totalKobo: 0, creatorCount: 0, estimatedFeesKobo: 0,
    minimumPayoutKobo: MIN_PAYOUT_KOBO,
    held: [] as PayoutHold[],
    belowMinimumCount: 0, belowMinimumKobo: 0,
    ...(warnings.length ? { warnings } : {}),
    updatedAt: now.toISOString(),
  };
  await runRef.create(base);

  const owed = await db.collection(CREATOR_BALANCES).where("availableKobo", ">", 0).get();
  const balances = owed.docs.map((d) => readBalance(d.id, d.data())).sort((a, b) => b.availableKobo - a.availableKobo);
  const held: PayoutHold[] = [];
  let belowMinimumCount = 0, belowMinimumKobo = 0;

  for (const balance of balances) {
    if (balance.availableKobo < MIN_PAYOUT_KOBO) {
      belowMinimumCount++;
      belowMinimumKobo += balance.availableKobo;
      continue;
    }
    const userRef = db.collection("users").doc(balance.uid);
    const [profileSnap, bankSnap] = await Promise.all([userRef.get(), userRef.collection("payoutDetails").doc("bank").get()]);
    const profile = profileSnap.data();
    const displayName = typeof profile?.displayName === "string" ? profile.displayName : "Unnamed creator";
    const bank = bankSnap.data();
    const hold = payoutHoldReason(profile) ?? bankHoldReason(bank, now.getTime());
    if (hold || !bank) {
      held.push({ uid: balance.uid, displayName, availableKobo: balance.availableKobo, reason: hold ?? "No verified bank account" });
      continue;
    }
    await db.runTransaction(async (tx) => {
      const fresh = readBalance(balance.uid, (await tx.get(balanceRef(db, balance.uid))).data());
      if (fresh.availableKobo < MIN_PAYOUT_KOBO) return;
      const line: PayoutLine = {
        uid: balance.uid,
        displayName,
        ...(typeof profile?.handle === "string" ? { handle: profile.handle } : {}),
        ...(typeof profile?.photoURL === "string" ? { photoURL: profile.photoURL } : {}),
        amountKobo: fresh.availableKobo,
        bankName: String(bank.bankName ?? ""),
        accountLast4: String(bank.accountNumber ?? "").slice(-4),
        accountName: String(bank.accountName ?? ""),
        status: "reserved",
        transferReference: transferReference(runId, balance.uid),
      };
      tx.update(balanceRef(db, balance.uid), { ...reservationPatch(fresh.availableKobo, "reserve"), reservedRunId: runId });
      tx.update(runRef, { lines: FieldValue.arrayUnion(line) });
    });
  }

  const final = await loadRun(db, runId);
  const summary = summarize(final.lines);
  const status: PayoutRunStatus = final.lines.length > 0 ? "pending_approval" : "cancelled";
  await runRef.update({
    status, ...summary, held, belowMinimumCount, belowMinimumKobo,
    ...(final.lines.length === 0 ? { decisionNote: "Nobody was payable — nothing was reserved." } : {}),
    updatedAt: new Date().toISOString(),
  });
  if (status === "pending_approval") {
    await notifySuperAdmins(db, "💰 Payout approval required",
      `${actor.displayName ?? "Finance"} prepared a payout: ${summary.creatorCount} creators, ${formatKobo(summary.totalKobo)}.`);
  }
  return loadRun(db, runId);
}

/** Release one line's reservation back to the creator's available balance. */
async function releaseLine(db: Firestore, runId: string, uid: string, reason: string): Promise<void> {
  const runRef = db.collection(PAYOUT_RUNS).doc(runId);
  await db.runTransaction(async (tx) => {
    const run = (await tx.get(runRef)).data() as PayoutRun | undefined;
    const lines = run?.lines ?? [];
    const line = lines.find((l) => l.uid === uid);
    if (!line || line.status !== "reserved") return;
    line.status = "released";
    line.failureReason = reason;
    line.updatedAt = new Date().toISOString();
    tx.update(balanceRef(db, uid), { ...reservationPatch(line.amountKobo, "release"), reservedRunId: FieldValue.delete() });
    tx.update(runRef, { lines, ...summarize(lines), updatedAt: line.updatedAt });
  });
}

export async function closeRunWithoutSending(db: Firestore, actor: Actor, runId: string, kind: "reject" | "cancel", note: string): Promise<PayoutRun> {
  const run = await loadRun(db, runId);
  if (kind === "reject" && !actor.isSuperAdmin) throw new HttpError(403, "Only a Super Admin can reject a payout run.");
  if (kind === "cancel" && !actor.isSuperAdmin && run.preparedBy !== actor.uid) throw new HttpError(403, "Only the person who prepared this run can cancel it.");
  const resumable = (run.status === "rejected" || run.status === "cancelled") && run.lines.some((l) => l.status === "reserved");
  if (!["pending_approval", "preparing"].includes(run.status) && !resumable) {
    throw new HttpError(409, `This run is ${run.status.replace(/_/g, " ")} and can't be ${kind === "reject" ? "rejected" : "cancelled"}.`);
  }
  if (kind === "reject" && note.trim().length < 3) throw new HttpError(400, "Tell finance why you're rejecting it.");
  const runRef = db.collection(PAYOUT_RUNS).doc(runId);
  const at = new Date().toISOString();
  await runRef.update({
    status: kind === "reject" ? "rejected" : "cancelled",
    decidedBy: actor.uid, decisionNote: note.trim().slice(0, 600), decidedAt: at, updatedAt: at,
  });
  for (const line of run.lines) {
    if (line.status === "reserved") await releaseLine(db, runId, line.uid, kind === "reject" ? "Run rejected" : "Run cancelled");
  }
  if (kind === "reject") {
    await notifyUser(db, run.preparedBy, "Payout run rejected", note.trim() || "A Super Admin rejected the payout run.", "/admin");
  }
  return loadRun(db, runId);
}

export interface TransferOutcome {
  status: "paid" | "failed" | "reversed" | "processing";
  reason?: string;
  transferCode?: string;
}

/** Map a Paystack transfer status onto our outcome. */
export function outcomeFromPaystack(status: unknown): TransferOutcome["status"] {
  switch (status) {
    case "success": return "paid";
    case "reversed": return "reversed";
    case "failed": case "abandoned": case "blocked": case "rejected": return "failed";
    default: return "processing";
  }
}

/**
 * Apply a transfer's final (or interim) state to its run line and the creator ledger. Idempotent:
 * webhooks, "Check status" and the send call itself may all report the same outcome.
 * Returns null when the reference does not belong to a ledger-era run.
 */
export async function applyTransferOutcome(db: Firestore, reference: string, outcome: TransferOutcome): Promise<{ changed: boolean; uid: string; amountKobo: number; status: PayoutLineStatus } | null> {
  const link = (await db.collection("payoutTransfers").doc(reference).get()).data();
  if (!link || link.collection !== PAYOUT_RUNS || typeof link.runId !== "string" || typeof link.uid !== "string") return null;
  const runRef = db.collection(PAYOUT_RUNS).doc(link.runId);
  const uid = link.uid as string;

  return db.runTransaction(async (tx) => {
    const runSnap = await tx.get(runRef);
    const run = runSnap.data() as PayoutRun | undefined;
    const lines = run?.lines ?? [];
    const line = lines.find((l) => l.uid === uid && l.transferReference === reference);
    if (!run || !line) return null;
    const at = new Date().toISOString();
    const returnCount = line.returnCount ?? 0;
    let changed = false;
    let review: string | undefined;

    if (outcome.status === "processing") {
      if (outcome.transferCode && line.transferCode !== outcome.transferCode) { line.transferCode = outcome.transferCode; changed = true; }
    } else if (outcome.status === "paid") {
      if (line.status === "processing") {
        line.status = "paid"; line.paidAt = at; delete line.failureReason; changed = true;
      } else if (line.status === "failed" || line.status === "reversed") {
        // Already returned to the creator's balance, yet Paystack now says it was paid: take it
        // back out of available so it can't be paid twice, and flag for a human.
        const lateRef = entryRef(db, uid, `latepaid_${reference}_${returnCount}`);
        if (!(await tx.get(lateRef)).exists) {
          postEntryInTransaction(tx, db, {
            uid, entryId: `latepaid_${reference}_${returnCount}`, type: "payout_direct", amountKobo: -line.amountKobo,
            period: periodKeyOf(new Date(at)), description: "Payout confirmed by Paystack after it was marked failed",
            refs: { runId: run.id, transferReference: reference }, createdAt: at,
          });
          review = `Paystack confirmed ${line.displayName}'s transfer after it was marked ${line.status}. The balance was corrected; check with Paystack.`;
          line.status = "paid"; line.paidAt = at; changed = true;
        }
      }
    } else if (line.status === "processing" || line.status === "paid") {
      const returnId = `returned_${reference}_${returnCount + 1}`;
      if (!(await tx.get(entryRef(db, uid, returnId))).exists) {
        postEntryInTransaction(tx, db, {
          uid, entryId: returnId, type: "payout_returned", amountKobo: line.amountKobo,
          period: periodKeyOf(new Date(at)),
          description: outcome.status === "reversed" ? "Payout reversed by the bank — owed again" : "Payout failed — owed again",
          refs: { runId: run.id, transferReference: reference }, createdAt: at,
        });
      }
      line.status = outcome.status;
      line.failureReason = outcome.reason ?? (outcome.status === "reversed" ? "Transfer was reversed" : "Transfer failed");
      line.returnCount = returnCount + 1;
      changed = true;
    }
    if (!changed) return { changed, uid, amountKobo: line.amountKobo, status: line.status };
    line.updatedAt = at;
    const status = run.status === "sending" ? "sending" : deriveRunStatus(lines, run.status);
    tx.update(runRef, { lines, status, updatedAt: at, ...(review ? { reviewRequired: review } : {}) });
    return { changed, uid, amountKobo: line.amountKobo, status: line.status };
  });
}

interface BulkItem { reference?: string; recipient?: string; transfer_code?: string; status?: string }

export async function sendRun(db: Firestore, actor: Actor, runId: string): Promise<PayoutRun> {
  if (!actor.isSuperAdmin) throw new HttpError(403, "Only a Super Admin can send payouts.");
  if (!payoutsEnabled()) {
    throw new HttpError(403, "Creator payouts are switched off on this server. Set CREATOR_PAYOUTS_ENABLED=true once the release checklist in docs/creator-ledger.md is complete.");
  }
  const runRef = db.collection(PAYOUT_RUNS).doc(runId);
  const run = await db.runTransaction(async (tx) => {
    const snap = await tx.get(runRef);
    if (!snap.exists) throw new HttpError(404, "Payout run not found.");
    const data = { id: snap.id, ...snap.data() } as PayoutRun;
    const stale = data.status === "sending" && Date.now() - Date.parse(data.updatedAt) > STALE_SENDING_MS;
    if (data.status !== "pending_approval" && !stale) throw new HttpError(409, `This run is ${data.status.replace(/_/g, " ")} — it can't be sent.`);
    if (data.preparedBy === actor.uid) throw new HttpError(403, "You prepared this run, so someone else has to approve it.");
    const at = new Date().toISOString();
    tx.update(runRef, {
      status: "sending", approvedBy: actor.uid, ...(actor.displayName ? { approvedByName: actor.displayName } : {}),
      approvedAt: at, updatedAt: at, lastError: FieldValue.delete(),
    });
    return data;
  });

  const backToPending = (message: string) => runRef.update({ status: "pending_approval", lastError: message, updatedAt: new Date().toISOString() });

  // 1. Re-read bank details now; anyone who lost them is released (still owed, rolls over).
  const sendable: { line: PayoutLine; recipient: string }[] = [];
  for (const line of run.lines.filter((l) => l.status === "reserved")) {
    const userRef = db.collection("users").doc(line.uid);
    const [profileSnap, bankSnap] = await Promise.all([userRef.get(), userRef.collection("payoutDetails").doc("bank").get()]);
    const bank = bankSnap.data();
    const hold = payoutHoldReason(profileSnap.data()) ?? bankHoldReason(bank);
    if (hold || !bank) {
      await releaseLine(db, runId, line.uid, `${hold ?? "No verified bank account"} — still owed, rolls over`);
      continue;
    }
    sendable.push({ line, recipient: bank.recipientCode as string });
  }
  if (sendable.length === 0) {
    const current = await loadRun(db, runId);
    await runRef.update({ status: deriveRunStatus(current.lines, "cancelled"), updatedAt: new Date().toISOString() });
    return loadRun(db, runId);
  }

  // 2. Balance must cover the transfers AND Paystack's transfer fees (platform-paid).
  const totalKobo = sendable.reduce((s, c) => s + c.line.amountKobo, 0);
  const feesKobo = sendable.reduce((s, c) => s + paystackTransferFeeKobo(c.line.amountKobo), 0);
  let availableKobo: number;
  try {
    const bal = await paystack<{ currency: string; balance: number }[]>("/balance");
    availableKobo = bal.data.find((b) => b.currency === "NGN")?.balance ?? 0;
  } catch (error) {
    await backToPending("Couldn't read the Paystack balance.");
    throw error;
  }
  if (availableKobo < totalKobo + feesKobo) {
    const message = `Insufficient Paystack balance: ${formatKobo(availableKobo)} available, ${formatKobo(totalKobo + feesKobo)} needed (incl. ${formatKobo(feesKobo)} transfer fees).`;
    await backToPending(message);
    throw new HttpError(400, message + " Top up and try again.");
  }

  // 3. Per chunk: write-ahead, then transfer.
  for (let i = 0; i < sendable.length; i += BULK_LIMIT) {
    const chunk = sendable.slice(i, i + BULK_LIMIT);
    const sentAt = new Date().toISOString();
    await db.runTransaction(async (tx) => {
      const current = (await tx.get(runRef)).data() as PayoutRun;
      const lines = current.lines;
      for (const c of chunk) {
        const line = lines.find((l) => l.uid === c.line.uid);
        if (!line || line.status !== "reserved") continue;
        line.status = "processing"; line.sentAt = sentAt; line.updatedAt = sentAt;
        postEntryInTransaction(tx, db, {
          uid: line.uid, entryId: `payout_${line.transferReference}`, type: "payout", amountKobo: -line.amountKobo,
          period: periodKeyOf(new Date(sentAt)), description: `Payout to ${line.bankName || "bank"} ••${line.accountLast4 ?? ""}`,
          refs: { runId, transferReference: line.transferReference }, actorUid: actor.uid, createdAt: sentAt,
        });
        tx.set(balanceRef(db, line.uid), { reservedRunId: FieldValue.delete() }, { merge: true });
        tx.set(db.collection("payoutTransfers").doc(line.transferReference), {
          collection: PAYOUT_RUNS, runId, uid: line.uid, amountKobo: line.amountKobo, createdAt: sentAt,
        });
      }
      tx.update(runRef, { lines, updatedAt: sentAt });
    });

    try {
      const res = await paystack<BulkItem[]>("/transfer/bulk", {
        method: "POST",
        body: JSON.stringify({
          currency: "NGN",
          source: "balance",
          transfers: chunk.map((c) => ({
            amount: c.line.amountKobo,
            recipient: c.recipient,
            reference: c.line.transferReference,
            reason: "ÍléOtaku creator payout",
          })),
        }),
      });
      const items = Array.isArray(res.data) ? res.data : [];
      for (const c of chunk) {
        const item = items.find((it) => it.reference === c.line.transferReference);
        const status = item ? outcomeFromPaystack(item.status) : "processing";
        await applyTransferOutcome(db, c.line.transferReference, {
          status, transferCode: item?.transfer_code, ...(status === "failed" ? { reason: "Paystack rejected the transfer" } : {}),
        });
      }
    } catch (error) {
      if (error instanceof HttpError && error.status === 400) {
        // Paystack refused the whole request: nothing in this chunk was sent.
        for (const c of chunk) await applyTransferOutcome(db, c.line.transferReference, { status: "failed", reason: `Paystack refused the request: ${error.message}` });
      } else {
        // Unknown — the transfers may or may not exist. Leave them processing; the webhook or
        // "Check status" resolves each one by its reference. Never resend blindly.
        await runRef.update({ lastError: "Paystack did not confirm part of this run. Use Check status before doing anything else.", updatedAt: new Date().toISOString() });
      }
    }
  }

  const final = await loadRun(db, runId);
  await runRef.update({ status: deriveRunStatus(final.lines, "processing"), ...summarize(final.lines), updatedAt: new Date().toISOString() });
  await Promise.all(final.lines
    .filter((l) => l.status === "processing" || l.status === "paid")
    .map((l) => notifyUser(db, l.uid, "Your payout is on its way 💰", `${formatKobo(l.amountKobo)} is being sent to your ${l.bankName || "bank"} account.`, "/creator")));
  return loadRun(db, runId);
}

/** Ask Paystack for the real state of every in-flight transfer in a run. */
export async function reconcileRun(db: Firestore, runId: string): Promise<PayoutRun> {
  const run = await loadRun(db, runId);
  for (const line of run.lines.filter((l) => l.status === "processing")) {
    try {
      const res = await paystack<{ status?: string; transfer_code?: string; reason?: string }>(`/transfer/verify/${encodeURIComponent(line.transferReference)}`);
      const status = outcomeFromPaystack(res.data?.status);
      await applyTransferOutcome(db, line.transferReference, {
        status, transferCode: res.data?.transfer_code, ...(status !== "paid" && res.data?.reason ? { reason: res.data.reason } : {}),
      });
    } catch (error) {
      const notFound = error instanceof HttpError && /not found/i.test(error.message);
      const old = line.sentAt && Date.now() - Date.parse(line.sentAt) > 30 * 60 * 1000;
      if (notFound && old) await applyTransferOutcome(db, line.transferReference, { status: "failed", reason: "Paystack has no record of this transfer" });
    }
  }
  const final = await loadRun(db, runId);
  if (final.status !== "sending") await db.collection(PAYOUT_RUNS).doc(runId).update({ status: deriveRunStatus(final.lines, final.status), updatedAt: new Date().toISOString() });
  return loadRun(db, runId);
}

export async function listRuns(db: Firestore, take = 30): Promise<PayoutRun[]> {
  const snap = await db.collection(PAYOUT_RUNS).orderBy("preparedAt", "desc").limit(take).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PayoutRun);
}

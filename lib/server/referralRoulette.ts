import type { Firestore } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import {
  REFERRAL_CLEARANCE_DAYS, REFERRAL_PURCHASE_WINDOW_DAYS, passWindowFor, prizeForRoll,
} from "@/lib/referralRoulette";

/**
 * Referral roulette, server side (see lib/referralRoulette.ts for the rules and prizes).
 *
 * Nothing runs on a schedule: spins are discovered and unlocked when the referrer opens their
 * rewards (GET /api/referrals/rewards), and checked again at the moment they spin.
 *
 * referralSpins/{refereeUid} (doc id = the invited friend, so one spin per friend, ever):
 *   { referrerUid, refereeUid, source: "paystack" | "coins", sourceRef, paidAt, unlocksAt,
 *     status: "pending" | "ready" | "spun" | "void", voidReason?, prizeId?, prizeLabel?,
 *     durationMs?, passFrom?, passUntil?, spunAt?, createdAt }
 */

export const REFERRAL_SPINS = "referralSpins";
const DAY = 86_400_000;

const ms = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : NaN);

export type Clearance = { state: "clear" } | { state: "wait"; reason: string } | { state: "void"; reason: string };

/**
 * Whether the friend's payment still stands. A processed refund or a lost chargeback voids the
 * spin; a refund in progress, an open chargeback, or a coin wallet under refund review waits.
 */
export function clearanceOf(
  source: unknown,
  charge: Record<string, unknown> | undefined,
  coinControls: Record<string, unknown> | undefined,
): Clearance {
  if (source === "paystack") {
    if (!charge) return { state: "wait", reason: "Their payment isn't confirmed yet." };
    const refund = charge.refundStatus;
    if (refund === "processed") return { state: "void", reason: "Their payment was refunded." };
    if (typeof refund === "string" && refund !== "failed") return { state: "wait", reason: "Their payment has a refund in progress." };
    if (charge.disputeStatus === "lost") return { state: "void", reason: "Their payment was charged back." };
    if (charge.disputeStatus === "open") return { state: "wait", reason: "Their payment is being disputed." };
    return { state: "clear" };
  }
  if (source === "coins") {
    if (coinControls?.coinRefundHold === true || coinControls?.coinRefundReviewRequired === true)
      return { state: "wait", reason: "Their coin purchase is under review." };
    return { state: "clear" };
  }
  return { state: "void", reason: "Unknown payment." };
}

interface Purchase { source: string; sourceRef: string; paidAt: number }

/** The friend's first real-money Platinum/Oba purchase within the window after they joined. */
export function qualifyingPurchase(slices: Record<string, unknown>[], joinedAt: number): Purchase | null {
  const deadline = joinedAt + REFERRAL_PURCHASE_WINDOW_DAYS * DAY;
  let best: Purchase | null = null;
  for (const s of slices) {
    if ((s.source !== "paystack" && s.source !== "coins") || typeof s.sourceRef !== "string" || !s.sourceRef) continue;
    if (!(Number(s.totalKobo ?? s.amountKobo) > 0)) continue;
    const paidAt = ms(s.createdAt);
    if (!Number.isFinite(paidAt) || paidAt < joinedAt || paidAt > deadline) continue;
    if (!best || paidAt < best.paidAt) best = { source: s.source, sourceRef: s.sourceRef, paidAt };
  }
  return best;
}

async function clearanceFor(db: Firestore, spin: Record<string, unknown>): Promise<Clearance> {
  if (spin.source === "paystack") {
    const charge = await db.collection("paystackCharges").doc(String(spin.sourceRef)).get();
    return clearanceOf("paystack", charge.exists ? charge.data() : undefined, undefined);
  }
  const controls = await db.collection("coinWalletControls").doc(String(spin.refereeUid)).get();
  return clearanceOf(spin.source, undefined, controls.exists ? controls.data() : undefined);
}

/**
 * Finds new spins for this referrer's invited friends and unlocks the ones that have cleared.
 * Friends whose window closed without a purchase are marked so they aren't looked at again.
 */
export async function syncReferralSpins(db: Firestore, referrerUid: string, now = Date.now()): Promise<void> {
  const [claims, spins] = await Promise.all([
    db.collection("referralClaims").where("referrerUid", "==", referrerUid).limit(500).get(),
    db.collection(REFERRAL_SPINS).where("referrerUid", "==", referrerUid).limit(500).get(),
  ]);
  const known = new Map<string, Record<string, unknown>>();
  spins.forEach((doc) => known.set(doc.id, doc.data()));

  for (const claim of claims.docs) {
    const c = claim.data();
    const refereeUid = typeof c.newUid === "string" ? c.newUid : claim.id;
    if (known.has(refereeUid) || c.spinCheck === "none" || refereeUid === referrerUid) continue;
    const joinedAt = Number.isFinite(ms(c.refereeJoinedAt)) ? ms(c.refereeJoinedAt) : ms(c.createdAt);
    if (!Number.isFinite(joinedAt)) continue;
    const slices = await db.collection("platinumRevenue").where("uid", "==", refereeUid).get();
    const purchase = qualifyingPurchase(slices.docs.map((d) => d.data()), joinedAt);
    if (!purchase) {
      if (now > joinedAt + REFERRAL_PURCHASE_WINDOW_DAYS * DAY)
        await claim.ref.set({ spinCheck: "none", spinCheckedAt: new Date(now).toISOString() }, { merge: true });
      continue;
    }
    const spinRef = db.collection(REFERRAL_SPINS).doc(refereeUid);
    const created = await db.runTransaction(async (tx) => {
      const existing = await tx.get(spinRef);
      if (existing.exists) return existing.data()!;
      const record = {
        referrerUid, refereeUid, source: purchase.source, sourceRef: purchase.sourceRef,
        paidAt: new Date(purchase.paidAt).toISOString(),
        unlocksAt: new Date(purchase.paidAt + REFERRAL_CLEARANCE_DAYS * DAY).toISOString(),
        status: "pending", createdAt: new Date(now).toISOString(),
      };
      tx.create(spinRef, record);
      return record;
    });
    known.set(refereeUid, created);
  }

  for (const [refereeUid, spin] of Array.from(known)) {
    if (spin.status !== "pending" || spin.referrerUid !== referrerUid) continue;
    if (!(ms(spin.unlocksAt) <= now)) continue;
    const clearance = await clearanceFor(db, spin);
    if (clearance.state === "wait") continue;
    const patch = clearance.state === "clear"
      ? { status: "ready", readyAt: new Date(now).toISOString() }
      : { status: "void", voidReason: clearance.reason, voidedAt: new Date(now).toISOString() };
    await db.collection(REFERRAL_SPINS).doc(refereeUid).set(patch, { merge: true });
  }
}

export interface SpinOutcome {
  prizeId: string;
  prizeLabel: string;
  durationMs: number;
  passFrom: string;
  passUntil: string;
}

/**
 * Spins once: checks the friend's payment still stands, draws the prize from `roll`
 * (0 ≤ roll < ROULETTE_TOTAL_WEIGHT, drawn by the caller with crypto.randomInt) and extends
 * the referrer's Platinum-features pass. A spin can only ever be used once.
 */
export async function spinReferral(db: Firestore, uid: string, spinId: string, roll: number, now = Date.now()): Promise<SpinOutcome> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(spinId)) throw new HttpError(400, "Invalid spin.");
  const prize = prizeForRoll(roll);
  const spinRef = db.collection(REFERRAL_SPINS).doc(spinId);
  const userRef = db.collection("users").doc(uid);

  const result = await db.runTransaction(async (tx) => {
    const spinSnap = await tx.get(spinRef);
    if (!spinSnap.exists) throw new HttpError(404, "Spin not found.");
    const spin = spinSnap.data()!;
    if (spin.referrerUid !== uid) throw new HttpError(404, "Spin not found.");
    if (spin.status === "spun") throw new HttpError(409, "You've already used this spin.");
    if (spin.status === "void") throw new HttpError(409, typeof spin.voidReason === "string" ? spin.voidReason : "This spin is no longer available.");
    if (!(ms(spin.unlocksAt) <= now)) throw new HttpError(409, "This spin isn't unlocked yet.");

    const chargeRef = spin.source === "paystack" ? db.collection("paystackCharges").doc(String(spin.sourceRef)) : null;
    const controlsRef = spin.source === "coins" ? db.collection("coinWalletControls").doc(String(spin.refereeUid)) : null;
    const [userSnap, chargeSnap, controlsSnap] = await Promise.all([
      tx.get(userRef),
      chargeRef ? tx.get(chargeRef) : Promise.resolve(null),
      controlsRef ? tx.get(controlsRef) : Promise.resolve(null),
    ]);
    if (!userSnap.exists) throw new HttpError(404, "Account not found.");
    const clearance = clearanceOf(
      spin.source,
      chargeSnap?.exists ? chargeSnap.data() : undefined,
      controlsSnap?.exists ? controlsSnap.data() : undefined,
    );
    if (clearance.state === "void") {
      tx.update(spinRef, { status: "void", voidReason: clearance.reason, voidedAt: new Date(now).toISOString() });
      return { voided: clearance.reason } as const;
    }
    if (clearance.state === "wait") throw new HttpError(409, `${clearance.reason} Try again once it's settled.`);

    const window = passWindowFor(userSnap.data()!, prize.durationMs, now);
    tx.update(userRef, { platinumPassUntil: window.until });
    tx.update(spinRef, {
      status: "spun", prizeId: prize.id, prizeLabel: prize.label, durationMs: prize.durationMs,
      passFrom: window.from, passUntil: window.until, spunAt: new Date(now).toISOString(),
    });
    return { prizeId: prize.id, prizeLabel: prize.label, durationMs: prize.durationMs, passFrom: window.from, passUntil: window.until };
  });
  if ("voided" in result) throw new HttpError(409, String(result.voided));
  return result;
}

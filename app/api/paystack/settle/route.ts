import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import {
  COIN_PACKS,
  PLATINUM_PLANS,
  WHITE_VERIFICATION_DAYS,
  WHITE_VERIFICATION_PRICE_NGN,
} from "@/lib/catalog";

export const dynamic = "force-dynamic";

/**
 * Settles a Paystack card charge — the ONLY place a card payment may grant coins or an
 * entitlement.
 *
 * Audit finding (master sprint Part D): every card flow used to credit the user client-side the
 * moment the Paystack popup resolved. `verifyPaystackPayment()` existed but nothing called it, and
 * the webhook only handled `transfer.*`, so there was no server-side credit path at all — closing
 * the popup without paying (or replaying an old reference) still got you the goods, and
 * firestore.rules let the client write `coins`/`isPlatinum` directly anyway.
 *
 * This route closes that by refusing to credit anything until all of the following hold:
 *  - the caller's Firebase ID token verifies (so nobody can settle "as" someone else);
 *  - Paystack itself reports the transaction as `success`, read with the SECRET key server-side;
 *  - the charge's currency is NGN and its amount matches the catalog price of the exact thing
 *    being claimed (an underpayment for a cheap pack can't be redeemed for an expensive one);
 *  - the charge's `metadata.uid` is the caller's own uid;
 *  - the reference has never been settled before — enforced by `tx.create()` on
 *    `paystackCharges/{reference}`, which throws if the document already exists, so two
 *    concurrent settles of one reference can't both credit.
 *
 * Requires FIREBASE_SERVICE_ACCOUNT and PAYSTACK_SECRET_KEY in the server environment.
 */

interface PaystackVerifyResponse {
  data?: {
    status?: string;
    amount?: number;
    currency?: string;
    metadata?: Record<string, unknown>;
  };
}

/** What a verified charge entitles the payer to, derived from its own metadata + the catalog. */
type Entitlement =
  | { kind: "coins"; coins: number; description: string; expectedNGN: number }
  | { kind: "platinum"; tier: string; months: number; description: string; expectedNGN: number }
  | { kind: "verification"; description: string; expectedNGN: number };

function resolveEntitlement(metadata: Record<string, unknown>): Entitlement | null {
  const type = typeof metadata.type === "string" ? metadata.type : "";

  if (type === "coin_purchase") {
    const pack = COIN_PACKS.find((p) => p.id === metadata.packId);
    if (!pack) return null;
    return {
      kind: "coins",
      coins: pack.coins + pack.bonus,
      description: `Purchased ${pack.label}`,
      expectedNGN: pack.priceNGN,
    };
  }

  if (type === "platinum_subscription") {
    const plan = PLATINUM_PLANS.find((p) => p.tier === metadata.tier);
    if (!plan) return null;
    return {
      kind: "platinum",
      tier: plan.tier,
      months: plan.months,
      description: `Subscribed to Platinum (${plan.label})`,
      expectedNGN: plan.priceNGN,
    };
  }

  if (type === "verification") {
    // Only the white badge is ever sold (Part A) — a creator/publisher badge is free and
    // admin-granted, so a charge claiming one is not a thing that can be settled.
    if (metadata.tier && metadata.tier !== "white") return null;
    return {
      kind: "verification",
      description: `Verification (${WHITE_VERIFICATION_DAYS} days)`,
      expectedNGN: WHITE_VERIFICATION_PRICE_NGN,
    };
  }

  return null;
}

export async function POST(request: Request) {
  const { idToken, reference } = await request.json();

  if (!idToken || typeof reference !== "string" || !reference.trim()) {
    return Response.json({ success: false, message: "Invalid settlement request." }, { status: 400 });
  }

  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!secretKey || !serviceAccountJson) {
    return Response.json({ success: false, message: "Payments aren't fully configured." }, { status: 500 });
  }
  if (!getApps().length) {
    initializeApp({ credential: cert(JSON.parse(serviceAccountJson)) });
  }

  let uid: string;
  try {
    uid = (await getAuth().verifyIdToken(idToken)).uid;
  } catch {
    return Response.json({ success: false, message: "Your session has expired — please sign in again." }, { status: 401 });
  }

  // ---- Ask Paystack what actually happened, with the secret key ----
  let verified: PaystackVerifyResponse["data"];
  try {
    const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${secretKey}` },
      cache: "no-store",
    });
    const body = (await res.json()) as PaystackVerifyResponse;
    if (!res.ok || body?.data?.status !== "success") {
      return Response.json({ success: false, message: "That payment hasn't completed." }, { status: 402 });
    }
    verified = body.data;
  } catch {
    return Response.json({ success: false, message: "Couldn't reach Paystack to verify the payment." }, { status: 502 });
  }

  const metadata = (verified?.metadata ?? {}) as Record<string, unknown>;
  if (metadata.uid !== uid) {
    return Response.json({ success: false, message: "That payment belongs to another account." }, { status: 403 });
  }
  if (verified?.currency !== "NGN") {
    return Response.json({ success: false, message: "Unexpected payment currency." }, { status: 400 });
  }

  const entitlement = resolveEntitlement(metadata);
  if (!entitlement) {
    return Response.json({ success: false, message: "That payment doesn't match anything we sell." }, { status: 400 });
  }
  // Paystack reports the minor unit (kobo).
  if ((verified?.amount ?? 0) < entitlement.expectedNGN * 100) {
    return Response.json({ success: false, message: "The amount paid doesn't match that item's price." }, { status: 400 });
  }

  const db = getFirestore();
  const chargeRef = db.collection("paystackCharges").doc(reference);
  const userRef = db.collection("users").doc(uid);

  try {
    await db.runTransaction(async (tx) => {
      const [chargeSnap, userSnap] = await Promise.all([tx.get(chargeRef), tx.get(userRef)]);
      if (chargeSnap.exists) throw new Error("ALREADY_SETTLED");
      if (!userSnap.exists) throw new Error("NO_PROFILE");

      const user = userSnap.data()!;
      const now = new Date();
      const balance = user.coins ?? 0;
      let balanceAfter = balance;
      const ledger: Record<string, unknown> = {
        userId: uid,
        type: "purchase",
        amount: 0,
        description: entitlement.description,
        amountNGN: entitlement.expectedNGN,
        paystackRef: reference,
        serverVerified: true,
        createdAt: now.toISOString(),
      };

      if (entitlement.kind === "coins") {
        balanceAfter = balance + entitlement.coins;
        tx.update(userRef, { coins: balanceAfter });
        ledger.amount = entitlement.coins;
        ledger.category = "coins";
      } else if (entitlement.kind === "platinum") {
        // Stack onto a still-running subscription rather than truncating it.
        const current = user.platinumUntil ? new Date(user.platinumUntil).getTime() : NaN;
        const base = Number.isFinite(current) && current > now.getTime() ? new Date(current) : now;
        const until = new Date(base);
        until.setMonth(until.getMonth() + entitlement.months);
        tx.update(userRef, {
          isPlatinum: true,
          platinumTier: entitlement.tier,
          platinumUntil: until.toISOString(),
        });
        ledger.category = "platinum";
      } else {
        const current = user.verificationExpiresAt ? new Date(user.verificationExpiresAt).getTime() : NaN;
        const base = Number.isFinite(current) && current > now.getTime() ? current : now.getTime();
        tx.update(userRef, {
          isVerified: true,
          verifiedType: null,
          verificationExpiresAt: new Date(base + WHITE_VERIFICATION_DAYS * 86_400_000).toISOString(),
        });
        ledger.category = "verification";
      }

      ledger.balanceAfter = balanceAfter;
      tx.set(userRef.collection("transactions").doc(), ledger);
      // Last: the consumed-reference marker. create() throws if it already exists, which is what
      // makes a replayed reference a no-op instead of a second credit.
      tx.create(chargeRef, {
        reference,
        uid,
        kind: entitlement.kind,
        amountNGN: entitlement.expectedNGN,
        settledAt: now.toISOString(),
      });
    });

    return Response.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN";
    if (message === "ALREADY_SETTLED") {
      // Not an error from the payer's perspective — they already have what they paid for.
      return Response.json({ success: true, alreadySettled: true });
    }
    const friendly =
      message === "NO_PROFILE"
        ? "Couldn't find your account."
        : "Payment verified but crediting it failed — contact support with reference " + reference;
    return Response.json({ success: false, message: friendly }, { status: 500 });
  }
}

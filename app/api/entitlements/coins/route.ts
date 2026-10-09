import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import {
  PLATINUM_COIN_PRICES,
  PLATINUM_PLANS,
  WHITE_VERIFICATION_DAYS,
  WHITE_VERIFICATION_PRICE_COINS,
} from "@/lib/catalog";

export const dynamic = "force-dynamic";

/**
 * Buys Platinum or the white verification badge with COINS, server-side.
 *
 * These two used to be plain client writes (purchasePlatinumWithCoins / purchaseWhiteVerification
 * in lib/payments.ts): read the balance, deduct it, set `isPlatinum`/`isVerified` — all from the
 * browser. Moving them here is what makes it possible to forbid the client from writing those
 * entitlement fields at all (see firestore.rules' users/{uid} update rule), which in turn is what
 * stops someone granting themselves Platinum with a raw updateDoc and no spend.
 *
 * The balance check and the deduction happen inside one Firestore transaction, so two concurrent
 * requests can't both spend the same coins.
 *
 * Requires FIREBASE_SERVICE_ACCOUNT in the server environment.
 */
export async function POST(request: Request) {
  const { idToken, item, tier } = await request.json();

  if (!idToken || (item !== "platinum" && item !== "verification")) {
    return Response.json({ success: false, message: "Invalid purchase request." }, { status: 400 });
  }
  if (item === "platinum" && tier !== "monthly" && tier !== "annual") {
    return Response.json({ success: false, message: "Unknown Platinum plan." }, { status: 400 });
  }

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!serviceAccountJson) {
    return Response.json({ success: false, message: "FIREBASE_SERVICE_ACCOUNT is not configured." }, { status: 500 });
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

  const price =
    item === "platinum" ? PLATINUM_COIN_PRICES[tier as "monthly" | "annual"] : WHITE_VERIFICATION_PRICE_COINS;

  const db = getFirestore();
  const userRef = db.collection("users").doc(uid);

  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists) throw new Error("NO_PROFILE");
      const user = snap.data()!;

      const balance = user.coins ?? 0;
      if (balance < price) throw new Error("INSUFFICIENT_COINS");

      const now = new Date();
      const balanceAfter = balance - price;
      const patch: Record<string, unknown> = { coins: balanceAfter };
      let description: string;
      let category: string;

      if (item === "platinum") {
        const plan = PLATINUM_PLANS.find((p) => p.tier === tier)!;
        const current = user.platinumUntil ? new Date(user.platinumUntil).getTime() : NaN;
        const base = Number.isFinite(current) && current > now.getTime() ? new Date(current) : now;
        const until = new Date(base);
        until.setMonth(until.getMonth() + plan.months);
        patch.isPlatinum = true;
        patch.platinumTier = tier;
        patch.platinumUntil = until.toISOString();
        description = `Platinum (${plan.label}) — paid with coins`;
        category = "platinum";
      } else {
        // Creator/Publisher badges are free and admin-granted (Part A), so a coin purchase can
        // only ever buy the white badge — `verifiedType: null` is what makes it white.
        const current = user.verificationExpiresAt ? new Date(user.verificationExpiresAt).getTime() : NaN;
        const base = Number.isFinite(current) && current > now.getTime() ? current : now.getTime();
        patch.isVerified = true;
        patch.verifiedType = null;
        patch.verificationExpiresAt = new Date(base + WHITE_VERIFICATION_DAYS * 86_400_000).toISOString();
        description = `Verification (${WHITE_VERIFICATION_DAYS} days) — paid with coins`;
        category = "verification";
      }

      tx.update(userRef, patch);
      tx.set(userRef.collection("transactions").doc(), {
        userId: uid,
        type: "spend",
        amount: -price,
        balanceAfter,
        description,
        category,
        serverVerified: true,
        createdAt: now.toISOString(),
      });
    });

    return Response.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN";
    const friendly =
      message === "INSUFFICIENT_COINS"
        ? "You don't have enough coins for this."
        : message === "NO_PROFILE"
          ? "Couldn't find your account."
          : "Couldn't complete that purchase. Please try again.";
    return Response.json({ success: false, message: friendly }, { status: 400 });
  }
}

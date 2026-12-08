import { antiCheatGate } from "@/lib/server/antiCheat";
import { HOLD_MESSAGE, onCheatHold } from "@/lib/antiCheat";
import { getAuth } from "firebase-admin/auth";
import {
  ADS_FREE_HOUR_PRICE,
  OBA_COIN_PRICES,
  PLATINUM_COIN_PRICES,
  PLATINUM_PLANS,
  WHITE_VERIFICATION_DAYS,
  WHITE_VERIFICATION_PRICE_COINS,
} from "@/lib/catalog";
import { coinWalletPatch, readCoinWallet, spendPurchasedCoinWallet, coinSpendLedgerFields, coinWalletControlPatch, mergeCoinWalletProfile } from "@/lib/server/coinWallet";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { ngnToKobo } from "@/lib/server/ledgerMath";
import { platinumWindow, recordPlatinumRevenueInTx } from "@/lib/server/platinumPool";
import { grantObaInTx, obaWindow } from "@/lib/server/oba";
import { isObaTier, obaActiveNow } from "@/lib/oba";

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
  const { idToken, item, tier } = (await request.json().catch(() => ({}))) as { idToken?: string; item?: string; tier?: string };

  if (!idToken || (item !== "platinum" && item !== "verification" && item !== "ads_free_hour")) {
    return Response.json({ success: false, message: "Invalid purchase request." }, { status: 400 });
  }
  if (item === "platinum" && tier !== "monthly" && tier !== "annual" && !isObaTier(tier)) {
    return Response.json({ success: false, message: "Unknown Platinum plan." }, { status: 400 });
  }

  let uid: string;
  let db: ReturnType<typeof adminDb>;
  try {
    db = adminDb();
    uid = (await getAuth().verifyIdToken(idToken)).uid;
  } catch {
    return Response.json({ success: false, message: "Your session has expired — please sign in again." }, { status: 401 });
  }
  const gate = await antiCheatGate(uid, "buy", "entitlements/coins");
  if (gate) return gate;

  const price =
    item === "platinum" ? (isObaTier(tier) ? OBA_COIN_PRICES[tier] : PLATINUM_COIN_PRICES[tier as "monthly" | "annual"])
      : item === "verification" ? WHITE_VERIFICATION_PRICE_COINS
      : ADS_FREE_HOUR_PRICE;

  const userRef = db.collection("users").doc(uid);
  const walletControlRef = db.collection("coinWalletControls").doc(uid);

  try {
    await db.runTransaction(async (tx) => {
      const [snap, walletControlSnap] = await Promise.all([tx.get(userRef), tx.get(walletControlRef)]);
      if (!snap.exists) throw new Error("NO_PROFILE");
      const user = snap.data()!;
      if (onCheatHold(user)) throw new Error("ON_HOLD");
      // Oba includes Platinum: nobody holds both, and an Oba member never pays for Platinum.
      if (item === "platinum" && !isObaTier(tier) && obaActiveNow(user)) throw new Error("ALREADY_OBA");
      const walletProfile = mergeCoinWalletProfile(user, walletControlSnap.exists ? walletControlSnap.data() ?? {} : {});

      const purchasedBalance = readCoinWallet(user).paid;
      if (purchasedBalance < price) throw new Error("INSUFFICIENT_PAID_COINS");

      const now = new Date();
      const walletAfter = spendPurchasedCoinWallet(walletProfile, price);
      const balanceAfter = walletAfter.total;
      const patch: Record<string, unknown> = coinWalletPatch(walletAfter);
      let description: string;
      let category: string;

      const transactionRef = userRef.collection("transactions").doc();
      if (item === "platinum") {
        const plan = PLATINUM_PLANS.find((p) => p.tier === tier)!;
        const oba = isObaTier(tier);
        const window = oba ? obaWindow(user, plan.months, now) : platinumWindow(user, plan.months, now);
        if (oba) {
          Object.assign(patch, grantObaInTx(tx, db, uid, user, plan.tier, window));
        } else {
          patch.isPlatinum = true;
          patch.platinumTier = tier;
          patch.platinumUntil = window.end.toISOString();
        }
        description = `${oba ? "Oba" : "Platinum"} (${plan.label}) — paid with coins`;
        category = "platinum";
        // Only the verified naira behind the coins (net of VAT and fees) funds creators.
        const costBasisKobo = ngnToKobo(walletAfter.costBasisSpentNGN);
        if (costBasisKobo > 0) {
          recordPlatinumRevenueInTx(tx, db, {
            uid, source: "coins", sourceRef: transactionRef.id, window, amountKobo: costBasisKobo,
            netKobo: Math.min(costBasisKobo, ngnToKobo(walletAfter.netBasisSpentNGN)), tier: plan.tier,
          });
        }
      } else if (item === "verification") {
        // Creator/Publisher badges are free and admin-granted (Part A), so a coin purchase can
        // only ever buy the white badge — `verifiedType: null` is what makes it white.
        const current = user.verificationExpiresAt ? new Date(user.verificationExpiresAt).getTime() : NaN;
        const base = Number.isFinite(current) && current > now.getTime() ? current : now.getTime();
        patch.isVerified = true;
        patch.verifiedType = null;
        patch.verificationExpiresAt = new Date(base + WHITE_VERIFICATION_DAYS * 86_400_000).toISOString();
        description = `Verification (${WHITE_VERIFICATION_DAYS} days) — paid with coins`;
        category = "verification";
      } else {
        const expiry = typeof user.adsFreeUntil === "string"
          ? new Date(user.adsFreeUntil).getTime() : 0;
        const currentPlatinumExpiry = typeof user.platinumUntil === "string"
          ? new Date(user.platinumUntil).getTime() : 0;
        if (obaActiveNow(user) || (user.isPlatinum === true && (user.isAdmin === true || user.isFounder === true ||
          currentPlatinumExpiry > now.getTime()))) {
          throw new Error("ALREADY_ADS_FREE");
        }
        const start = Number.isFinite(expiry) ? Math.max(now.getTime(), expiry) : now.getTime();
        patch.adsFreeUntil = new Date(start + 60 * 60 * 1000).toISOString();
        description = "Bought one hour ad-free";
        category = "ads_free";
      }

      tx.update(userRef, patch);
      tx.set(walletControlRef, coinWalletControlPatch(walletAfter), { merge: true });
      tx.set(transactionRef, {
        userId: uid,
        type: "spend",
        amount: -price,
        balanceAfter,
        description,
        category,
        ...coinSpendLedgerFields(walletAfter),
        serverVerified: true,
        createdAt: now.toISOString(),
      });
    });

    return Response.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN";
    const locked = message.includes("temporarily locked while a Paystack refund");
    const friendly = locked
      ? message
      : message === "INSUFFICIENT_PAID_COINS"
        ? "Not enough coins for this purchase."
        : message === "ON_HOLD"
          ? HOLD_MESSAGE
        : message === "ALREADY_OBA"
          ? "You're Oba, which already includes everything in Platinum."
        : message === "ALREADY_ADS_FREE"
          ? "Your Platinum membership already removes ads."
        : message === "NO_PROFILE"
          ? "Couldn't find your account."
          : "Couldn't complete that purchase. Please try again.";
    return Response.json({ success: false, message: friendly }, { status: locked || message === "ON_HOLD" ? 423 : 400 });
  }
}

import "server-only";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { COIN_PACKS, PLATINUM_PLANS, WHITE_VERIFICATION_DAYS, WHITE_VERIFICATION_PRICE_NGN } from "@/lib/catalog";
import { creditMixedCoins, coinWalletPatch, coinWalletControlPatch, mergeCoinWalletProfile } from "@/lib/server/coinWallet";
import { platinumWindow, recordPlatinumRevenueInTx } from "@/lib/server/platinumPool";
import { grantObaInTx, obaWindow } from "@/lib/server/oba";
import { isObaTier } from "@/lib/oba";
import { estimatePaystackFeeKobo, netRevenueKobo, vatInKobo } from "@/lib/earningsConfig";
import { adCheckout, topUpProblem } from "@/lib/adsConfig";
import { addFundingInTx, readCampaignForFunding } from "@/lib/server/adCampaigns";

interface PaystackVerifyResponse {
  data?: {
    status?: string;
    amount?: number;
    requested_amount?: number;
    fees?: number | null;
    currency?: string;
    metadata?: Record<string, unknown>;
  };
}

/** What a verified charge entitles the payer to, derived from its own metadata + the catalog. */
type Entitlement =
  | { kind: "coins"; coins: number; paidCoins: number; description: string; expectedNGN: number }
  | { kind: "platinum"; tier: string; months: number; description: string; expectedNGN: number }
  | { kind: "verification"; description: string; expectedNGN: number }
  | { kind: "ad_funding"; campaignId: string; budgetKobo: number; vatKobo: number; description: string; expectedNGN: number };

function resolveEntitlement(metadata: Record<string, unknown>): Entitlement | null {
  const type = typeof metadata.type === "string" ? metadata.type : "";

  if (type === "coin_purchase") {
    const pack = COIN_PACKS.find((p) => p.id === metadata.packId);
    if (!pack) return null;
    return {
      kind: "coins",
      coins: pack.coins + pack.bonus,
      paidCoins: pack.coins,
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
      description: isObaTier(plan.tier) ? `Became Oba (${plan.label})` : `Subscribed to Platinum (${plan.label})`,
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

  if (type === "ad_funding") {
    // ÍléOtaku Ads (lib/adsConfig.ts): the budget is chosen by the advertiser, so the price is
    // recomputed here from the budget (+ VAT) rather than trusted from the checkout.
    const budgetKobo = Number(metadata.budgetKobo);
    const campaignId = typeof metadata.campaignId === "string" ? metadata.campaignId : "";
    if (topUpProblem(budgetKobo) || !/^[A-Za-z0-9_-]{6,64}$/.test(campaignId)) return null;
    const checkout = adCheckout(budgetKobo);
    if (checkout.totalKobo % 100 !== 0) return null;
    return {
      kind: "ad_funding", campaignId, budgetKobo, vatKobo: checkout.vatKobo,
      description: "Ad budget top-up", expectedNGN: checkout.totalKobo / 100,
    };
  }

  return null;
}


/** `cheat` marks a refusal only a tampered checkout can cause (lib/antiCheat.ts). */
export type SettlementCheat = "foreign_reference" | "underpaid" | "unknown_product";

export class SettlementError extends Error {
  constructor(public status: number, message: string, public cheat?: SettlementCheat) { super(message); }
}

/** Both browser checkout and HMAC-signed charge.success settle through this
 * same server-verified path. The payment reference is a unique transaction
 * key, so Paystack retries and a concurrent browser response cannot double-pay. */
export async function settlePaystackReference(uid: string, reference: string): Promise<{ success: true; alreadySettled?: boolean }> {
  if (!/^[A-Za-z0-9_.-]{6,160}$/.test(reference)) throw new SettlementError(400, "Invalid payment reference.");
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new SettlementError(503, "Paystack isn't configured.");

  let verified: NonNullable<PaystackVerifyResponse["data"]>;
  try {
    const response = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
      headers: { Authorization: "Bearer " + secret }, cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    const body = await response.json() as PaystackVerifyResponse;
    // A gateway outage is retryable; acknowledging its webhook as a permanent
    // invalid payment would leave genuine buyers uncredited.
    if (!response.ok) throw new SettlementError(502, "Paystack verification temporarily unavailable.");
    if (body.data?.status !== "success") throw new SettlementError(402, "Payment has not yet been confirmed.");
    verified = body.data;
  } catch (error) {
    if (error instanceof SettlementError) throw error;
    throw new SettlementError(502, "Paystack verification temporarily unavailable.");
  }
  const metadata = verified.metadata ?? {};
  if (metadata.uid !== uid) throw new SettlementError(403, "Payment belongs to another account.", "foreign_reference");
  if (verified.currency !== "NGN") throw new SettlementError(400, "Invalid payment currency.");
  const entitlement = resolveEntitlement(metadata);
  if (!entitlement) throw new SettlementError(400, "Unknown paid product.", "unknown_product");
  // Paystack can pass processing fees to the customer. In that case:
  // requested_amount is the product price, fees is the extra processing fee,
  // and amount is the customer's total debit. Never compare the total debit
  // directly with our catalogue price, and never trust the requested amount
  // without reconciling the total against the reported fee.
  const expectedKobo = entitlement.expectedNGN * 100;
  if (typeof verified.requested_amount === "number") {
    const requestedAmount = verified.requested_amount;
    const fees = verified.fees ?? 0;
    if (
      !Number.isSafeInteger(requestedAmount) ||
      requestedAmount !== expectedKobo ||
      !Number.isSafeInteger(fees) ||
      fees < 0 ||
      !Number.isSafeInteger(verified.amount) ||
      verified.amount !== requestedAmount + fees
    ) {
      // Paying less than the catalogue price only happens with an edited checkout.
      const underpaid = Number.isSafeInteger(requestedAmount) && requestedAmount < expectedKobo;
      throw new SettlementError(400, "Payment amount does not match product.", underpaid ? "underpaid" : undefined);
    }
  } else if (verified.amount !== expectedKobo) {
    // Older/alternate Paystack responses may omit requested_amount. Preserve
    // the original strict check rather than guessing how fees were applied.
    const underpaid = typeof verified.amount === "number" && verified.amount < expectedKobo;
    throw new SettlementError(400, "Payment amount does not match product.", underpaid ? "underpaid" : undefined);
  }

  // What the platform keeps: the price minus VAT minus the Paystack fee WE paid. When Paystack
  // passed its fee to the customer (requested_amount + fees), we paid none. When the response has
  // no fee figure, assume the standard local-card fee.
  const customerPaidFee = typeof verified.requested_amount === "number" && (verified.fees ?? 0) > 0;
  const merchantFeeKobo = customerPaidFee ? 0
    : Number.isSafeInteger(verified.fees) && (verified.fees as number) >= 0 ? (verified.fees as number)
    : estimatePaystackFeeKobo(expectedKobo);
  const vatKobo = vatInKobo(expectedKobo);
  const netKobo = netRevenueKobo(expectedKobo, merchantFeeKobo);

  const db = adminDb();
  const chargeRef = db.collection("paystackCharges").doc(reference);
  const userRef = db.collection("users").doc(uid);
  const walletControlRef = db.collection("coinWalletControls").doc(uid);
  return db.runTransaction(async tx => {
    const [charge, buyer, walletControlSnap] = await Promise.all([tx.get(chargeRef), tx.get(userRef), tx.get(walletControlRef)]);
    const campaignRef = entitlement.kind === "ad_funding" ? await readCampaignForFunding(tx, db, entitlement.campaignId, uid) : null;
    if (charge.exists) {
      if (charge.data()?.uid !== uid) throw new SettlementError(403, "Reference belongs to another buyer.");
      return { success: true as const, alreadySettled: true };
    }
    if (!buyer.exists) throw new SettlementError(404, "Buyer profile not found.");
    const profile = buyer.data()!;
    const walletProfile = mergeCoinWalletProfile(profile, walletControlSnap.exists ? walletControlSnap.data() ?? {} : {});
    const now = new Date();
    const previous = typeof profile.coins === "number" ? profile.coins : 0;
    let balanceAfter = previous;
    const ledger: Record<string, unknown> = {
      userId: uid, type: "purchase", amount: 0,
      description: entitlement.description, amountNGN: entitlement.expectedNGN,
      paystackRef: reference, serverVerified: true, createdAt: now.toISOString(),
    };
    if (entitlement.kind === "coins") {
      const credited = creditMixedCoins(walletProfile, entitlement.coins, entitlement.paidCoins, entitlement.paidCoins, entitlement.expectedNGN, netKobo / 100);
      balanceAfter = credited.total;
      tx.update(userRef, coinWalletPatch(credited));
      tx.set(walletControlRef, coinWalletControlPatch(credited), { merge: true });
      ledger.amount = entitlement.coins; ledger.category = "coins";
      ledger.paidCoinsCredited = entitlement.paidCoins;
      ledger.bonusCoinsCredited = entitlement.coins - entitlement.paidCoins;
      ledger.coinAccountingVersion = 2;
      ledger.pricedPaidCoinsCredited = entitlement.paidCoins;
      ledger.paidCoinCostBasisNGNCredited = entitlement.expectedNGN;
      ledger.paidCoinNetBasisNGNCredited = netKobo / 100;
    } else if (entitlement.kind === "platinum") {
      const oba = isObaTier(entitlement.tier);
      const window = oba ? obaWindow(profile, entitlement.months, now) : platinumWindow(profile, entitlement.months, now);
      tx.update(userRef, oba
        ? grantObaInTx(tx, db, uid, profile, entitlement.tier, window)
        : { isPlatinum: true, platinumTier: entitlement.tier, platinumUntil: window.end.toISOString() });
      // Recognise the fee across the months it pays for; this is what funds creators.
      recordPlatinumRevenueInTx(tx, db, {
        uid, source: "paystack", sourceRef: reference, window,
        amountKobo: entitlement.expectedNGN * 100, netKobo, tier: entitlement.tier,
      });
      ledger.category = "platinum";
      ledger.platinumWindowStart = window.start.toISOString();
      ledger.platinumWindowEnd = window.end.toISOString();
    } else if (entitlement.kind === "ad_funding") {
      // A paid charge for a campaign that's gone or ended still settles (the money arrived); it is
      // recorded without budget so finance can refund it.
      if (campaignRef) {
        addFundingInTx(tx, campaignRef, { amountKobo: entitlement.budgetKobo, vatKobo: entitlement.vatKobo, method: "paystack", reference });
      }
      ledger.category = "ads";
      ledger.adCampaignId = entitlement.campaignId;
      ledger.adBudgetKobo = entitlement.budgetKobo;
      ledger.adFundingApplied = Boolean(campaignRef);
    } else {
      const expiry = profile.verificationExpiresAt ? Date.parse(String(profile.verificationExpiresAt)) : NaN;
      const base = Number.isFinite(expiry) && expiry > now.getTime() ? expiry : now.getTime();
      tx.update(userRef, { isVerified: true, verifiedType: null, verificationExpiresAt: new Date(base + WHITE_VERIFICATION_DAYS * 86400000).toISOString() });
      ledger.category = "verification";
    }
    ledger.balanceAfter = balanceAfter;
    tx.set(userRef.collection("transactions").doc(), ledger);
    tx.create(chargeRef, {
      reference, uid, kind: entitlement.kind, amountNGN: entitlement.expectedNGN,
      merchantFeeKobo, vatKobo, netKobo,
      settledAt: now.toISOString(), settledVia: "verified-paystack",
    });
    return { success: true as const };
  });
}

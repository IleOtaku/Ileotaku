import { HttpError } from "./firebaseAdmin";

/**
 * Server-only coin provenance helpers.
 *
 * A user's visible `coins` balance remains the spendable total. paidCoins tracks only
 * base coins granted by a verified Paystack coin-pack settlement (or an explicitly
 * cash-backed transfer). bonusCoins tracks Phantom Coins: promotional/reward coins and pack bonuses.
 * Purchased and Phantom balances are never interchangeable at spend time.
 *
 * Legacy wallets without a consistent split are conservatively classified as promotional.
 * This prevents old, untraceable balances from becoming withdrawable money by assumption.
 */
export interface CoinWallet {
  total: number;
  paid: number;
  bonus: number;
}

export interface CoinSpend extends CoinWallet {
  paidSpent: number;
  bonusSpent: number;
}

const roundCoin = (value: number) => Math.round(value * 100) / 100;

export function readCoinWallet(profile: Record<string, unknown>): CoinWallet {
  const total = typeof profile.coins === "number" && Number.isFinite(profile.coins) && profile.coins >= 0
    ? roundCoin(profile.coins) : 0;
  const paid = profile.paidCoins;
  const bonus = profile.bonusCoins;
  if (typeof paid === "number" && Number.isFinite(paid) && paid >= 0 &&
      typeof bonus === "number" && Number.isFinite(bonus) && bonus >= 0 &&
      Math.abs(roundCoin(paid + bonus) - total) < 0.011) {
    return { total, paid: roundCoin(paid), bonus: roundCoin(bonus) };
  }
  // Existing balances predate provenance tracking. Never infer cash backing from an
  // aggregate balance; a separate reconciliation must prove any historic paid portion.
  return { total, paid: 0, bonus: total };
}

function spendFromBucket(profile: Record<string, unknown>, amount: number, bucket: "paid" | "bonus"): CoinSpend {
  const wallet = readCoinWallet(profile);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("INVALID_COIN_SPEND");
  }
  const spendAmount = roundCoin(amount);
  const available = bucket === "paid" ? wallet.paid : wallet.bonus;
  if (spendAmount <= 0 || available + 0.0001 < spendAmount) {
    throw new Error(bucket === "paid" ? "INSUFFICIENT_PAID_BALANCE" : "INSUFFICIENT_PHANTOM_BALANCE");
  }
  const paidSpent = bucket === "paid" ? spendAmount : 0;
  const bonusSpent = bucket === "bonus" ? spendAmount : 0;
  return {
    total: roundCoin(wallet.total - spendAmount),
    paid: roundCoin(wallet.paid - paidSpent),
    bonus: roundCoin(wallet.bonus - bonusSpent),
    paidSpent,
    bonusSpent,
  };
}

/** Debits only Paystack-funded Purchased Coins. Promotional balances are left untouched. */
export function spendPurchasedCoinWallet(profile: Record<string, unknown>, amount: number): CoinSpend {
  if (profile.coinRefundHold === true || profile.coinRefundReviewRequired === true) {
    throw new HttpError(423, "Purchased Coins are temporarily locked while a Paystack refund is being reconciled.");
  }
  return spendFromBucket(profile, amount, "paid");
}

/** Debits only Phantom Coins. Purchased Coins are left untouched. */
export function spendPhantomCoinWallet(profile: Record<string, unknown>, amount: number): CoinSpend {
  return spendFromBucket(profile, amount, "bonus");
}

export function creditBonusCoins(profile: Record<string, unknown>, amount: number): CoinWallet {
  const wallet = readCoinWallet(profile);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("INVALID_COIN_CREDIT");
  return { total: roundCoin(wallet.total + amount), paid: wallet.paid, bonus: roundCoin(wallet.bonus + amount) };
}

export function creditMixedCoins(profile: Record<string, unknown>, totalAmount: number, paidAmount: number): CoinWallet {
  const wallet = readCoinWallet(profile);
  if (!Number.isFinite(totalAmount) || !Number.isFinite(paidAmount) ||
      totalAmount < 0 || paidAmount < 0 || paidAmount > totalAmount + 0.0001) {
    throw new Error("INVALID_COIN_CREDIT");
  }
  const paid = roundCoin(paidAmount);
  return {
    total: roundCoin(wallet.total + totalAmount),
    paid: roundCoin(wallet.paid + paid),
    bonus: roundCoin(wallet.bonus + totalAmount - paid),
  };
}

export function coinWalletPatch(wallet: CoinWallet): { coins: number; paidCoins: number; bonusCoins: number } {
  return { coins: wallet.total, paidCoins: wallet.paid, bonusCoins: wallet.bonus };
}

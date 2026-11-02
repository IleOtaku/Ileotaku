/**
 * Server-only coin provenance helpers.
 *
 * A user's visible `coins` balance remains the spendable total. paidCoins tracks only
 * base coins granted by a verified Paystack coin-pack settlement (or an explicitly
 * cash-backed transfer). bonusCoins tracks promotional/reward coins and pack bonuses.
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

export function spendCoinWallet(profile: Record<string, unknown>, amount: number): CoinSpend {
  const wallet = readCoinWallet(profile);
  if (!Number.isFinite(amount) || amount <= 0 || wallet.total + 0.0001 < amount) {
    throw new Error("INSUFFICIENT_COIN_BALANCE");
  }
  // Spend promotional coins first so they cannot be converted into creator cash by
  // simply leaving purchased coins untouched while spending rewards.
  const bonusSpent = roundCoin(Math.min(wallet.bonus, amount));
  const paidSpent = roundCoin(amount - bonusSpent);
  return {
    total: roundCoin(wallet.total - amount),
    paid: roundCoin(wallet.paid - paidSpent),
    bonus: roundCoin(wallet.bonus - bonusSpent),
    paidSpent,
    bonusSpent,
  };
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

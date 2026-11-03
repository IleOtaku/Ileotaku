/** Client-safe interpretation of the server-maintained coin provenance buckets. */
export interface CoinBalances {
  purchased: number;
  phantom: number;
}

type CoinWalletLike = {
  coins?: unknown;
  paidCoins?: unknown;
  bonusCoins?: unknown;
};

/**
 * Mirrors readCoinWallet(): trust the split only when both buckets are valid and reconcile
 * to the total. Legacy or inconsistent balances are shown as Phantom until explicitly
 * reconciled; this function never promotes an unknown balance to Purchased Coins.
 */
export function getCoinBalances(profile: CoinWalletLike | null | undefined): CoinBalances {
  const total = typeof profile?.coins === "number" && Number.isFinite(profile.coins) && profile.coins >= 0
    ? Math.round(profile.coins * 100) / 100
    : 0;
  const paid = profile?.paidCoins;
  const bonus = profile?.bonusCoins;
  if (
    typeof paid === "number" && Number.isFinite(paid) && paid >= 0 &&
    typeof bonus === "number" && Number.isFinite(bonus) && bonus >= 0 &&
    Math.abs(Math.round((paid + bonus) * 100) / 100 - total) < 0.011
  ) {
    return {
      purchased: Math.round(paid * 100) / 100,
      phantom: Math.round(bonus * 100) / 100,
    };
  }
  return { purchased: 0, phantom: total };
}

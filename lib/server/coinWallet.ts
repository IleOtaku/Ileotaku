import { HttpError } from "./firebaseAdmin";

/** Share of a legacy coin's price kept after 7.5% VAT and a typical 1.5% fee. Kept dependency-free
 * here (wallet tests load this file in isolation); it must equal earningsConfig.LEGACY_NET_RATIO,
 * which scripts/test-creator-ledger.cjs checks. */
const LEGACY_NET_RATIO = 1 - 750 / 10750 - 0.015;

/**
 * Server-only coin wallet helpers. Real-money economy: every coin is a Purchased Coin bought through
 * Paystack — there is no way to mint free ("bonus"/Phantom) coins. The `bonusCoins` field remains
 * on profiles only as a legacy zero, retired by scripts/retire-phantom-coins.cjs.
 * Priced-lot quantity and NGN cost basis live only in private coinWalletControls documents.
 * Legacy paid coins without a verified basis remain spendable but are consumed first.
 *
 * Two values travel with priced coins: `costBasisNGN` (what the buyer paid, used for refunds and
 * revenue reporting) and `netBasisNGN` (what the platform kept after VAT and the Paystack fee).
 * Creator shares are taken from the net value, so a share can never exceed money actually kept.
 */
export interface CoinWallet { total: number; paid: number; bonus: number; pricedPaid: number; costBasisNGN: number; netBasisNGN: number; }
export interface CoinSpend extends CoinWallet { paidSpent: number; bonusSpent: number; pricedPaidSpent: number; costBasisSpentNGN: number; netBasisSpentNGN: number; }
const roundCoin = (value: number) => Math.round(value * 100) / 100;
const roundMoney = (value: number) => Math.round(value * 100) / 100;

/**
 * Merge public balances with trusted private controls. Cost-basis fields and refund
 * locks must come exclusively from coinWalletControls, never from a public profile.
 */
export function mergeCoinWalletProfile(
  profile: Record<string, unknown>,
  control: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...profile,
    ...control,
    coins: profile.coins,
    paidCoins: profile.paidCoins,
    bonusCoins: profile.bonusCoins,
    pricedPaidCoins: control.pricedPaidCoins,
    paidCoinCostBasisNGN: control.paidCoinCostBasisNGN,
    paidCoinNetBasisNGN: control.paidCoinNetBasisNGN,
    coinRefundHold: control.coinRefundHold,
    coinRefundReviewRequired: control.coinRefundReviewRequired,
  };
}

export function readCoinWallet(profile: Record<string, unknown>): CoinWallet {
  const total = typeof profile.coins === "number" && Number.isFinite(profile.coins) && profile.coins >= 0 ? roundCoin(profile.coins) : 0;
  const paid = profile.paidCoins, bonus = profile.bonusCoins;
  if (typeof paid === "number" && Number.isFinite(paid) && paid >= 0 && typeof bonus === "number" && Number.isFinite(bonus) && bonus >= 0 && Math.abs(roundCoin(paid + bonus) - total) < 0.011) {
    const pricedPaid = profile.pricedPaidCoins, costBasisNGN = profile.paidCoinCostBasisNGN;
    if (typeof pricedPaid === "number" && Number.isFinite(pricedPaid) && pricedPaid >= 0 && pricedPaid <= paid + 0.0001 &&
        typeof costBasisNGN === "number" && Number.isFinite(costBasisNGN) && costBasisNGN >= 0 &&
        ((pricedPaid <= 0.0001 && costBasisNGN <= 0.0001) || (pricedPaid > 0.0001 && costBasisNGN > 0))) {
      const rawNet = profile.paidCoinNetBasisNGN;
      // Coins bought before net values were recorded: assume VAT and a typical fee were taken.
      const netBasisNGN = typeof rawNet === "number" && Number.isFinite(rawNet) && rawNet >= 0 && rawNet <= costBasisNGN + 0.01
        ? roundMoney(rawNet)
        : roundMoney(costBasisNGN * LEGACY_NET_RATIO);
      return { total, paid: roundCoin(paid), bonus: roundCoin(bonus), pricedPaid: roundCoin(pricedPaid), costBasisNGN: roundMoney(costBasisNGN), netBasisNGN };
    }
    return { total, paid: roundCoin(paid), bonus: roundCoin(bonus), pricedPaid: 0, costBasisNGN: 0, netBasisNGN: 0 };
  }
  return { total, paid: 0, bonus: total, pricedPaid: 0, costBasisNGN: 0, netBasisNGN: 0 };
}

function spendFromBucket(profile: Record<string, unknown>, amount: number, bucket: "paid" | "bonus"): CoinSpend {
  const wallet = readCoinWallet(profile);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("INVALID_COIN_SPEND");
  const spendAmount = roundCoin(amount), available = bucket === "paid" ? wallet.paid : wallet.bonus;
  if (spendAmount <= 0 || available + 0.0001 < spendAmount) throw new Error(bucket === "paid" ? "INSUFFICIENT_PAID_BALANCE" : "INSUFFICIENT_PHANTOM_BALANCE");
  const paidSpent = bucket === "paid" ? spendAmount : 0, bonusSpent = bucket === "bonus" ? spendAmount : 0;
  const unpricedPaid = Math.max(0, wallet.paid - wallet.pricedPaid);
  const pricedPaidSpent = bucket === "paid" ? roundCoin(Math.max(0, spendAmount - unpricedPaid)) : 0;
  let costBasisSpentNGN = 0;
  let netBasisSpentNGN = 0;
  if (pricedPaidSpent > 0 && wallet.pricedPaid > 0) {
    const all = pricedPaidSpent >= wallet.pricedPaid - 0.0001;
    costBasisSpentNGN = all ? wallet.costBasisNGN : roundMoney(wallet.costBasisNGN * pricedPaidSpent / wallet.pricedPaid);
    netBasisSpentNGN = all ? wallet.netBasisNGN : roundMoney(wallet.netBasisNGN * pricedPaidSpent / wallet.pricedPaid);
  }
  const pricedPaid = roundCoin(wallet.pricedPaid - pricedPaidSpent);
  const costBasisNGN = pricedPaid <= 0.0001 ? 0 : roundMoney(Math.max(0, wallet.costBasisNGN - costBasisSpentNGN));
  const netBasisNGN = pricedPaid <= 0.0001 ? 0 : roundMoney(Math.min(costBasisNGN, Math.max(0, wallet.netBasisNGN - netBasisSpentNGN)));
  return { total: roundCoin(wallet.total - spendAmount), paid: roundCoin(wallet.paid - paidSpent), bonus: roundCoin(wallet.bonus - bonusSpent), pricedPaid, costBasisNGN, netBasisNGN, paidSpent, bonusSpent, pricedPaidSpent, costBasisSpentNGN: roundMoney(costBasisSpentNGN), netBasisSpentNGN: roundMoney(netBasisSpentNGN) };
}

export function spendPurchasedCoinWallet(profile: Record<string, unknown>, amount: number): CoinSpend {
  if (profile.coinRefundHold === true || profile.coinRefundReviewRequired === true) throw new HttpError(423, "Purchased Coins are temporarily locked while a Paystack refund is being reconciled.");
  return spendFromBucket(profile, amount, "paid");
}


export function creditMixedCoins(profile: Record<string, unknown>, totalAmount: number, paidAmount: number, pricedPaidAmount = 0, costBasisNGN = 0, netBasisNGN = costBasisNGN * LEGACY_NET_RATIO): CoinWallet {
  const wallet = readCoinWallet(profile);
  if (!Number.isFinite(totalAmount) || !Number.isFinite(paidAmount) || !Number.isFinite(pricedPaidAmount) || !Number.isFinite(costBasisNGN) ||
      totalAmount < 0 || paidAmount < 0 || paidAmount > totalAmount + 0.0001 || pricedPaidAmount < 0 || pricedPaidAmount > paidAmount + 0.0001 ||
      costBasisNGN < 0 || (pricedPaidAmount <= 0.0001 && costBasisNGN > 0.0001) || (pricedPaidAmount > 0.0001 && costBasisNGN <= 0)) throw new Error("INVALID_COIN_CREDIT");
  const paid = roundCoin(paidAmount);
  const net = Number.isFinite(netBasisNGN) ? Math.min(costBasisNGN, Math.max(0, netBasisNGN)) : 0;
  return { total: roundCoin(wallet.total + totalAmount), paid: roundCoin(wallet.paid + paid), bonus: roundCoin(wallet.bonus + totalAmount - paid), pricedPaid: roundCoin(wallet.pricedPaid + pricedPaidAmount), costBasisNGN: roundMoney(wallet.costBasisNGN + costBasisNGN), netBasisNGN: roundMoney(wallet.netBasisNGN + net) };
}

export function coinSpendLedgerFields(spend: CoinSpend) {
  return { coinAccountingVersion: 2, paidCoinsSpent: spend.paidSpent, pricedPaidCoinsSpent: spend.pricedPaidSpent, cashEligibleCoins: spend.pricedPaidSpent, cashEligibleValueNGN: spend.costBasisSpentNGN, netValueNGN: spend.netBasisSpentNGN };
}
export function coinWalletPatch(wallet: CoinWallet): { coins: number; paidCoins: number; bonusCoins: number } {
  return { coins: wallet.total, paidCoins: wallet.paid, bonusCoins: wallet.bonus };
}
export function coinWalletControlPatch(wallet: CoinWallet): { pricedPaidCoins: number; paidCoinCostBasisNGN: number; paidCoinNetBasisNGN: number } {
  return { pricedPaidCoins: wallet.pricedPaid, paidCoinCostBasisNGN: wallet.costBasisNGN, paidCoinNetBasisNGN: wallet.netBasisNGN };
}

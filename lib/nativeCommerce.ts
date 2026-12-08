import { COIN_PACKS, OBA_COIN_PRICES, PLATINUM_PLANS, PLATINUM_COIN_PRICES, WHITE_VERIFICATION_PRICE_NGN, WHITE_VERIFICATION_PRICE_COINS, WHITE_VERIFICATION_DAYS } from './catalog';
export function nativeCatalog() {
  return {
    plans: PLATINUM_PLANS.filter(plan => plan.tier === 'monthly' || plan.tier === 'annual').map(plan => ({ ...plan, coins: PLATINUM_COIN_PRICES[plan.tier as 'monthly' | 'annual'] })),
    // Separate from `plans` so app builds that only know Platinum never show Oba as a Platinum plan.
    obaPlans: PLATINUM_PLANS.filter(plan => plan.tier === 'oba_monthly' || plan.tier === 'oba_annual').map(plan => ({ ...plan, coins: OBA_COIN_PRICES[plan.tier as 'oba_monthly' | 'oba_annual'] })),
    packs: COIN_PACKS,
    verification: { priceNGN: WHITE_VERIFICATION_PRICE_NGN, coins: WHITE_VERIFICATION_PRICE_COINS, days: WHITE_VERIFICATION_DAYS },
  };
}
export function nativeCheckoutItem(body: Record<string, unknown> | null) {
  if (!body) return null;
  if (body.item === 'platinum' && (body.tier === 'monthly' || body.tier === 'annual' || body.tier === 'oba_monthly' || body.tier === 'oba_annual')) {
    const plan = PLATINUM_PLANS.find(plan => plan.tier === body.tier)!;
    return { amountNGN: plan.priceNGN, metadata: { type: 'platinum_subscription', tier: plan.tier } };
  }
  if (body.item === 'coins' && typeof body.packId === 'string') {
    const pack = COIN_PACKS.find(pack => pack.id === body.packId);
    if (pack) return { amountNGN: pack.priceNGN, metadata: { type: 'coin_purchase', packId: pack.id } };
  }
  if (body.item === 'verification') return { amountNGN: WHITE_VERIFICATION_PRICE_NGN, metadata: { type: 'verification', tier: 'white' } };
  return null;
}

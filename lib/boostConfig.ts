/** Pure boost pricing shared by browser UI and the purchase API. */
export interface BoostTierConfig {
  /** Coin cost to purchase this tier. */
  cost: number;
  /** How long the boost stays active once purchased. */
  hours: number;
  /** Multiplier applied to a post's base For You score while the boost is active. */
  multiplier: number;
  label: string;
}

export const BOOST_TIERS: Record<1 | 2 | 3, BoostTierConfig> = {
  1: { cost: 20, hours: 24, multiplier: 2, label: "Boost" },
  2: { cost: 60, hours: 48, multiplier: 5, label: "Super Boost" },
  3: { cost: 200, hours: 72, multiplier: 10, label: "Mega Boost" },
};

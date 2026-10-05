import type { Metadata } from "next";
import CtaBanner from "@/components/landing/CtaBanner";
import CoinPackages from "@/components/pricing/CoinPackages";
import ComparisonTable from "@/components/pricing/ComparisonTable";
import FaqAccordion from "@/components/pricing/FaqAccordion";
import HeroAndPlans from "@/components/pricing/HeroAndPlans";
import PlatinumSpotlight from "@/components/pricing/PlatinumSpotlight";

export const metadata: Metadata = {
  title: "Pricing & Platinum",
};

/**
 * Master sprint Part A: this page now offers exactly three things — the Free tier, Platinum
 * (₦2,000/month, ₦20,000/year, or coins) and coin packs. The hourly-Platinum card is gone with
 * the feature, and "Watch ads for coins" moved to where it's actually useful: every
 * "not enough coins" state and the coin wallet (see components/ads/WatchAdsCard's callers).
 * Everything still here — the comparison table, Platinum spotlight, FAQ — describes those same
 * tiers rather than selling anything extra.
 */
export default function PricingPage() {
  return (
    <div>
      <HeroAndPlans />
      <CoinPackages />
      <ComparisonTable />
      <PlatinumSpotlight />
      <FaqAccordion />
      <CtaBanner />
    </div>
  );
}

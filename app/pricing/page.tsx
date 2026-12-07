import type { Metadata } from "next";
import CtaBanner from "@/components/landing/CtaBanner";
import CoinPackages from "@/components/pricing/CoinPackages";
import ComparisonTable from "@/components/pricing/ComparisonTable";
import FaqAccordion from "@/components/pricing/FaqAccordion";
import HeroAndPlans from "@/components/pricing/HeroAndPlans";
import ObaShowcase from "@/components/pricing/ObaShowcase";
import PlatinumSpotlight from "@/components/pricing/PlatinumSpotlight";

export const metadata: Metadata = {
  title: "Pricing, Platinum & Oba",
};

/**
 * The Free tier, Platinum (₦2,000/month, ₦20,000/year, or coins), Oba above it (₦7,500/month,
 * ₦75,000/year, or coins) and coin packs. Every coin is bought with real money —
 * there are no free, ad-reward or bonus coins. Everything still here — the comparison table, Platinum spotlight, FAQ — describes those same
 * tiers rather than selling anything extra.
 */
export default function PricingPage() {
  return (
    <div>
      <HeroAndPlans />
      <ObaShowcase />
      <CoinPackages />
      <ComparisonTable />
      <PlatinumSpotlight />
      <FaqAccordion />
      <CtaBanner />
    </div>
  );
}

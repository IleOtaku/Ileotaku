import type { Metadata } from "next";
import PacksStore from "@/components/packs/PacksStore";

export const metadata: Metadata = {
  title: "Flair packs",
  description: "Limited-edition and creator-made flair packs for ÍléOtaku Platinum and Oba members: animated names, avatar auras and entrances.",
};

export default function PacksPage() {
  return <PacksStore />;
}

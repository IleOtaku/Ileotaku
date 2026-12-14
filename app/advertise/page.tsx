import type { Metadata } from "next";
import AdvertiseHome from "@/components/advertise/AdvertiseHome";

export const metadata: Metadata = {
  title: "Advertise on ÍléOtaku",
  description: "Self-serve ads across the ÍléOtaku feed, home page and readers. Fixed prices, prepaid budgets, live results.",
};

export default function AdvertisePage() {
  return <AdvertiseHome />;
}

import type { Metadata } from "next";
import CampaignDashboard from "@/components/advertise/CampaignDashboard";

export const metadata: Metadata = { title: "Campaign results", robots: { index: false } };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampaignDashboard id={id} />;
}

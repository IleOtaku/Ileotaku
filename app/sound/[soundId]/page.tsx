import type { Metadata } from "next";
import SoundPageClient from "@/components/feed/SoundPageClient";

export const metadata: Metadata = { title: "Sound" };

export default async function SoundPage({ params }: { params: Promise<{ soundId: string }> }) {
  const { soundId } = await params;
  return <SoundPageClient soundId={soundId} />;
}

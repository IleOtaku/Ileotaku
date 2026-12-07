import type { Metadata } from "next";
import AnimationWatchClient from "@/components/animation/AnimationWatchClient";
import { adminDb } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
const SAFE = /^[A-Za-z0-9_-]{1,150}$/;

export async function generateMetadata({ params }: { params: Promise<{ id: string; episodeId: string }> }): Promise<Metadata> {
  const { id, episodeId } = await params;
  if (!SAFE.test(id) || !SAFE.test(episodeId)) return { title: "Watch", robots: { index: false } };
  try {
    const series = await adminDb().collection("animationSeries").doc(id).get();
    if (!series.exists || series.data()?.status !== "approved") return { title: "Watch", robots: { index: false } };
    const ep = await series.ref.collection("episodes").doc(episodeId).get();
    const epTitle = ep.exists && ep.data()?.status === "approved" ? String(ep.data()?.title || "") : "";
    return {
      title: `${epTitle ? epTitle + " · " : ""}${series.data()?.title} | ÍléOtaku Screen`,
      description: String(series.data()?.synopsis || ""),
      robots: { index: false },
    };
  } catch { return { title: "Watch" }; }
}

export default async function WatchPage({ params }: { params: Promise<{ id: string; episodeId: string }> }) {
  const { id, episodeId } = await params;
  return <AnimationWatchClient id={id} episodeId={episodeId} />;
}

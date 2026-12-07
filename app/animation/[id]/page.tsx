import type { Metadata } from "next";
import AnimationDetailClient from "@/components/animation/AnimationDetailClient";
import { adminDb } from "@/lib/server/firebaseAdmin";
export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,150}$/.test(id)) return { title: "Animation", robots: { index: false } };
  try {
    const snap = await adminDb().collection("animationSeries").doc(id).get();
    if (!snap.exists || snap.data()?.status !== "approved") return { title: "Animation", robots: { index: false } };
    return { title: `${snap.data()?.title} | ÍléOtaku Screen`, description: snap.data()?.synopsis,
      openGraph: { title: String(snap.data()?.title), description: String(snap.data()?.synopsis || ""),
        images: snap.data()?.bannerUrl || snap.data()?.posterUrl ? [snap.data()?.bannerUrl || snap.data()?.posterUrl] : [] } };
  } catch { return { title: "Animation" }; }
}
export default async function AnimationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AnimationDetailClient id={id} />;
}

import type { Metadata } from "next";
import AnimationLibraryClient from "@/components/animation/AnimationLibraryClient";
export const metadata: Metadata = { title: "ÍléOtaku Screen — Animation", description: "Stream original animation by independent creators, open films and official free anime on ÍléOtaku Screen." };
export default function AnimationLibraryPage() { return <AnimationLibraryClient />; }

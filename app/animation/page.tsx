import type { Metadata } from "next";
import AnimationLibraryClient from "@/components/animation/AnimationLibraryClient";
export const metadata: Metadata = { title: "Animation Library", description: "Independent and openly licensed animation series. Watch animation by creators on ÍléOtaku." };
export default function AnimationLibraryPage() { return <AnimationLibraryClient />; }

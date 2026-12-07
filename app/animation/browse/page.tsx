import { Suspense } from "react";
import type { Metadata } from "next";
import ScreenBrowseClient from "@/components/animation/ScreenBrowseClient";

export const metadata: Metadata = { title: "Browse animation | ÍléOtaku Screen", description: "Browse original animation, open films and official free anime on ÍléOtaku Screen." };

export default function ScreenBrowsePage() {
  return <Suspense><ScreenBrowseClient /></Suspense>;
}

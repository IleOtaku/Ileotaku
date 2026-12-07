import { Suspense } from "react";
import type { Metadata } from "next";
import ScreenBrowseClient from "@/components/animation/ScreenBrowseClient";

export const metadata: Metadata = { title: "My List | ÍléOtaku Screen", robots: { index: false } };

export default function ScreenMyListPage() {
  return <Suspense><ScreenBrowseClient mode="list" /></Suspense>;
}

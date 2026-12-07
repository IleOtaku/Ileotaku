import type { Metadata } from "next";
import { Suspense } from "react";
import FeedSearchPage from "@/components/feed/FeedSearchPage";

export const metadata: Metadata = { title: "Search" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <FeedSearchPage />
    </Suspense>
  );
}

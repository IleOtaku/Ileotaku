import type { Metadata } from "next";
import { Suspense } from "react";
import SeriesPlayer from "@/components/feed/SeriesPlayer";
import { Spinner } from "@/components/ui";

export const metadata: Metadata = { title: "Series" };

export default async function SeriesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>}>
      <SeriesPlayer seriesId={id} />
    </Suspense>
  );
}

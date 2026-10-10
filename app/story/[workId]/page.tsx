import type { Metadata } from "next";
import ProseDetailClient from "@/components/reader/ProseDetailClient";
import { getPublishedSeries } from "@/lib/publishedSeries";

interface StoryPageProps {
  params: Promise<{ workId: string }>;
}

export async function generateMetadata({ params }: StoryPageProps): Promise<Metadata> {
  const { workId } = await params;
  const series = await getPublishedSeries(workId).catch(() => null);
  return { title: series?.title ?? "Prose Story" };
}

/** Prose work details/landing page — the reader itself lives at /story/[workId]/read/[chapterId]. */
export default async function StoryPage({ params }: StoryPageProps) {
  const { workId } = await params;
  return <ProseDetailClient workId={workId} />;
}

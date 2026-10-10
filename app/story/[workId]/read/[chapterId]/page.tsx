import type { Metadata } from "next";
import ProseReaderClient from "@/components/reader/ProseReaderClient";
import { getPublishedSeries } from "@/lib/publishedSeries";

interface StoryReaderPageProps {
  params: Promise<{ workId: string; chapterId: string }>;
}

export async function generateMetadata({ params }: StoryReaderPageProps): Promise<Metadata> {
  const { workId, chapterId } = await params;
  const series = await getPublishedSeries(workId).catch(() => null);
  return { title: series?.title ?? "Prose Story" };
}

export default async function StoryReaderPage({ params }: StoryReaderPageProps) {
  const { workId, chapterId } = await params;
  const chapterNumber = Number(chapterId);
  return (
    <ProseReaderClient
      workId={workId}
      initialChapterNumber={Number.isInteger(chapterNumber) && chapterNumber > 0 ? chapterNumber : undefined}
    />
  );
}

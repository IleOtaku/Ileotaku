import { Suspense } from "react";
import type { Metadata } from "next";
import ChapterWorkspace from "@/components/creator/ChapterWorkspace";

export const metadata: Metadata = { title: "Writing Room | Creator Studio" };
export default async function CreatorWritingRoomPage({ params }: { params: Promise<{ workId: string }> }) {
  const { workId } = await params;
  return <Suspense fallback={<p className="p-12 text-center text-muted">Opening the Writing Room…</p>}><ChapterWorkspace workId={workId} /></Suspense>;
}

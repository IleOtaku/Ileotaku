import type { Metadata } from "next";
import HashtagFeedClient from "@/components/feed/HashtagFeedClient";

export async function generateMetadata({ params }: { params: Promise<{ tag: string }> }): Promise<Metadata> {
  const { tag } = await params;
  return { title: `#${tag}` };
}

export default async function HashtagFeedPage({ params }: { params: Promise<{ tag: string }> }) {
  const { tag } = await params;
  return <HashtagFeedClient tag={decodeURIComponent(tag).toLowerCase()} />;
}

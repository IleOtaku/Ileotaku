import type { Metadata } from "next";
import { getPost } from "@/lib/creatorFeed";
import SinglePostClient from "@/components/feed/SinglePostClient";

interface SinglePostPageProps {
  params: Promise<{ postId: string }>;
}

export async function generateMetadata({ params }: SinglePostPageProps): Promise<Metadata> {
  const { postId } = await params;
  const post = await getPost(postId);
  return { title: post ? `${post.displayName} on ÍléOtaku` : "Post" };
}

/** Shared-link landing page for one feed post — https://ileotaku.com/feed/[postId], per
 * the TikTok Feed Overhaul spec's share-sheet Copy Link/native-share URL. Renders the exact same
 * full-viewport TikTokFeedItem the main feed does, just as a single slide with a way back to the
 * full feed instead of a snap-scroll stack. */
export default async function SinglePostPage({ params }: SinglePostPageProps) {
  const { postId } = await params;
  return <SinglePostClient postId={postId} />;
}

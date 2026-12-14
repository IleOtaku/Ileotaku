/**
 * AI Shorts: the feed's third tab (Following · For You · AI Shorts). A short is any published video
 * post its creator marked "Made with AI" (creatorFeed.aiGenerated). Anyone can post one; they're
 * free to watch and earn through gifts like every feed post. AI posts still appear in For You,
 * always with the "AI-generated" label.
 *
 * Pure and client-safe; the server tab is app/api/feed/for-you with { feed: "ai" }.
 */
export const AI_LABEL = "AI-generated";

export function isAiShort(post: { aiGenerated?: unknown; mediaType?: unknown; isDraft?: unknown } | null | undefined): boolean {
  return post?.aiGenerated === true && post.mediaType === "video" && post.isDraft !== true;
}

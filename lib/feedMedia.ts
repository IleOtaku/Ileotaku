import { getVideoThumbnail } from "./cloudinary";

/** Explicit covers win; old auto-generated thumbnail URLs still self-heal. */
export function getPostVideoPoster(post: { videoUrl?: string | null; videoPosterUrl?: string | null; videoCoverUrl?: string | null }): string | undefined {
  if (post.videoCoverUrl) return post.videoCoverUrl;
  if (post.videoUrl) {
    const derived = getVideoThumbnail(post.videoUrl);
    if (derived !== post.videoUrl) return derived;
  }
  return post.videoPosterUrl || undefined;
}

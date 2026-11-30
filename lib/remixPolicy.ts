import type { UserProfile } from "@/types";

/** Whether others may Duet or Stitch this creator's videos (see creatorSettings.allowRemix). */
export function remixAllowed(author: Pick<UserProfile, "disableDownloads" | "creatorSettings"> | null | undefined): boolean {
  if (!author) return false;
  return author.creatorSettings?.allowRemix ?? author.disableDownloads !== true;
}

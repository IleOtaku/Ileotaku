/** Rights and approval constraints shared by creators, moderators and import scripts. */
export type AnimationStatus = "pending" | "approved" | "rejected" | "removed";
export type RightsBasis = "original" | "licensed" | "cc-by" | "cc-by-sa" | "public-domain";
export interface AnimationSeries {
  id: string;
  title: string;
  synopsis: string;
  posterUrl: string;
  authorId: string;
  creatorName: string;
  status: AnimationStatus;
  rightsBasis: RightsBasis | "official-link";
  rightsEvidenceUrl: string;
  license: string;
  licenseUrl: string;
  attribution: string;
  createdAt: string;
  updatedAt: string;
  source: "creator" | "open_license" | "official_external";
  reviewNote?: string;
}
export interface AnimationEpisode {
  id: string;
  seriesId: string;
  /** Enriched for admin review so episodes can be searched by their series title. */
  seriesTitle?: string;
  authorId: string;
  title: string;
  episodeNumber: number;
  videoUrl: string;
  officialUrl?: string;
  externalPlaylist?: boolean;
  posterUrl: string;
  durationSeconds: number;
  status: AnimationStatus;
  coins: number;
  rightsEvidenceUrl: string;
  attribution: string;
  createdAt: string;
  reviewNote?: string;
}
export const VALID_RIGHTS: RightsBasis[] = ["original", "licensed", "cc-by", "cc-by-sa", "public-domain"];
export function verifyRightsInput(value: unknown): value is RightsBasis {
  return typeof value === "string" && VALID_RIGHTS.includes(value as RightsBasis);
}
export function validateMediaUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 2000) return false;
  try {
    const u = new URL(url);
    const configured = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    if (!configured) return false;
    return u.protocol === "https:" && u.hostname === "res.cloudinary.com" &&
      u.pathname.startsWith("/" + configured + "/video/upload/") &&
      !u.pathname.includes("..");
  } catch { return false; }
}
export function validateEvidenceUrl(url: unknown): boolean {
  try {
    if (typeof url !== "string" || url.length < 12 || url.length > 1000) return false;
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !!parsed.hostname && !["localhost", "127.0.0.1"].includes(parsed.hostname);
  } catch { return false; }
}
export const idIsSafe = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,150}$/.test(value);

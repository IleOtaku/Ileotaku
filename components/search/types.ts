export interface SearchResultItem {
  id: string;
  title: string;
  image: string;
  author: string;
  authorVerified: boolean;
  /** 5-tier badge, denormalized from publishedSeries — see CreatorWork.authorVerifiedType's
   * doc comment in types/index.ts. Renders via lib/verification.ts's tierToBadgeUser(). */
  authorVerifiedType?: string | null;
  genres: string[];
  format: string;
  reads: number;
  chapters: number;
  rating: number;
  /** Missing Features sprint, Part 18 — the age gate's Search-side filter. */
  ageRating?: "G" | "PG" | "PG-13" | "R";
}

export type WorksFormatFilter = "all" | "manga" | "prose";

export interface SearchFilters {
  genres: string[];
  format: "Vertical Scroll" | "Manhua";
  rating: "Everyone" | "Teen" | "Mature";
  status: "" | "Ongoing" | "Completed" | "Hiatus";
  sort: "most-read" | "newest" | "highest-rated" | "most-bookmarked";
  africanOnly: boolean;
  freeOnly: boolean;
}

export const DEFAULT_FILTERS: SearchFilters = {
  genres: [],
  format: "Vertical Scroll",
  rating: "Everyone",
  status: "",
  sort: "most-read",
  africanOnly: false,
  freeOnly: false,
};

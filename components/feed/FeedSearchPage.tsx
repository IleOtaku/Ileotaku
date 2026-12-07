"use client";

import { useRouter, useSearchParams } from "next/navigation";
import FeedSearch from "./FeedSearch";

const TABS = ["top", "videos", "users", "sounds", "hashtags"] as const;

/** /feed/search?q=…&tab=… — the feed search as its own page, so "Others searched for" and
 * shared links land straight on results. */
export default function FeedSearchPage() {
  const router = useRouter();
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as (typeof TABS)[number]) : "top";
  return (
    <FeedSearch
      key={q}
      open
      page
      initialQuery={q}
      initialTab={tab}
      onClose={() => (window.history.length > 1 ? router.back() : router.push("/feed"))}
    />
  );
}

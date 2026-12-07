import { NextResponse } from "next/server";
import { adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { searchSounds, searchTags, searchUsers, searchVideos } from "@/lib/server/feedSearchServer";

export const dynamic = "force-dynamic";

const TABS = ["top", "videos", "users", "sounds", "hashtags"] as const;
type Tab = (typeof TABS)[number];

/**
 * GET ?q=…&tab=top|videos|users|sounds|hashtags → TikTok-style search over the feed. "top" mixes
 * the best videos with the best matching creators, sounds and hashtags; the other tabs list one
 * kind. Public: everything returned is already public on the feed.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
    const tab = (TABS as readonly string[]).includes(url.searchParams.get("tab") ?? "") ? (url.searchParams.get("tab") as Tab) : "top";
    if (!q) throw new HttpError(400, "Type something to search.");
    const db = adminDb();
    const headers = { "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=120" };
    if (tab === "users") return NextResponse.json({ users: await searchUsers(db, q, 30) }, { headers });
    if (tab === "hashtags") return NextResponse.json({ hashtags: await searchTags(db, q, 30) }, { headers });
    if (tab === "sounds") return NextResponse.json({ sounds: await searchSounds(db, q, 30) }, { headers });
    const sounds = await searchSounds(db, q, 10);
    if (tab === "videos") return NextResponse.json({ videos: await searchVideos(db, q, { take: 60, sounds }) }, { headers });
    const [videos, users, hashtags] = await Promise.all([
      searchVideos(db, q, { take: 30, sounds }),
      searchUsers(db, q, 3),
      searchTags(db, q, 3),
    ]);
    return NextResponse.json({ videos, users, sounds: sounds.slice(0, 3), hashtags }, { headers });
  });
}

import { NextResponse } from "next/server";
import { adminDb, handle } from "@/lib/server/firebaseAdmin";
import { suggest, trendingSearches } from "@/lib/server/feedSearchServer";

export const dynamic = "force-dynamic";

/** GET ?q=… → autocomplete suggestions; without q → what people are searching this week. */
export async function GET(request: Request) {
  return handle(async () => {
    const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 80);
    const db = adminDb();
    const headers = { "Cache-Control": "public, max-age=20, s-maxage=30, stale-while-revalidate=60" };
    if (!q) return NextResponse.json({ trending: await trendingSearches(db) }, { headers });
    return NextResponse.json({ suggestions: await suggest(db, q) }, { headers });
  });
}

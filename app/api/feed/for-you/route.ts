import { NextResponse } from "next/server";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { appVersionFromAgent, detectClient, recordPresence } from "@/lib/server/usageMetrics";
import { sweepScheduledSoon } from "@/lib/server/dueSweep";
import { loadAiPool, loadPool, loadViewer } from "@/lib/server/feedPool";
import { rankForYou } from "@/lib/server/feedRanker";
import { FEATURE_CAP, isFeatureKey } from "@/lib/feedFeatures";

export const dynamic = "force-dynamic";

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function ids(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && ID.test(v)).slice(-max);
}

function scores(value: unknown, max: number, keyOk: (k: string) => boolean, normalise: (k: string) => string, cap = 30): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, max)) {
    if (keyOk(k) && typeof v === "number" && Number.isFinite(v)) out[normalise(k)] = Math.max(-cap, Math.min(cap, v));
  }
  return out;
}

/**
 * POST → the next page of this viewer's For You feed, ranked on the server (lib/server/feedRanker.ts).
 * Works signed out. Body (all optional): exclude (ids already on screen), seen, hiddenPosts,
 * hiddenCreators, interests { tags, creators, features, recent } from the device (lib/feedPreferences.ts),
 * pageSize (1–20), and
 * feed: "ai" for the AI Shorts tab (the same ranking over AI videos only, lib/aiShorts.ts).
 */
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const uid = request.headers.get("authorization") ? (await authenticate(request, "user")).uid : undefined;
    const pageSize = Number.isInteger(body.pageSize) ? Math.min(20, Math.max(1, body.pageSize as number)) : 10;
    const interests = (body.interests && typeof body.interests === "object" ? body.interests : {}) as Record<string, unknown>;
    const db = adminDb();
    sweepScheduledSoon(db);
    // App versions before the usage ping still open the feed: count those signed-in app visits here.
    if (uid && detectClient(request.headers.get("user-agent"), request.headers.get("x-ileotaku-client")) === "app")
      await recordPresence(db, { key: `u_${uid}`, uid, client: "app", appVersion: appVersionFromAgent(request.headers.get("user-agent")) }).catch(() => false);
    const [pool, viewer] = await Promise.all([
      body.feed === "ai" ? loadAiPool(db) : loadPool(db),
      loadViewer(db, uid, {
        seen: ids(body.seen, 500),
        hiddenPosts: ids(body.hiddenPosts, 500),
        hiddenCreators: ids(body.hiddenCreators, 300),
        interestTags: scores(interests.tags, 120, (k) => k.length > 0 && k.length <= 64, (k) => k.toLowerCase()),
        interestCreators: scores(interests.creators, 80, (k) => ID.test(k), (k) => k),
        features: scores(interests.features, 400, isFeatureKey, (k) => k, FEATURE_CAP),
        recent: ids(interests.recent, 50),
      }),
    ]).catch((error) => {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, "The feed is busy. Please try again.");
    });
    const { posts, exhausted } = rankForYou(pool, viewer, { now: Date.now(), pageSize, exclude: new Set(ids(body.exclude, 400)) });
    return NextResponse.json({ success: true, posts, exhausted }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

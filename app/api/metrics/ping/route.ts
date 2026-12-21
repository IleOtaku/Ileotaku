import { getAuth } from "firebase-admin/auth";
import { adminDb, handle } from "@/lib/server/firebaseAdmin";
import { appVersionFromAgent, cleanVersion, detectClient, recordPresence, visitorKey } from "@/lib/server/usageMetrics";
import { sweepScheduledSoon } from "@/lib/server/dueSweep";

export const dynamic = "force-dynamic";

/** POST { visitorId?, appVersion? } — "I'm here today" from the website or the app. Signed-in
 * callers are counted by account (token optional and only verified, never stored); signed-out ones
 * by their random visitor id. Always answers 204 so a failed count never disturbs the page. */
export async function POST(request: Request) {
  return handle(async () => {
    const body = (await request.json().catch(() => null)) as { visitorId?: unknown; appVersion?: unknown } | null;
    const header = request.headers.get("authorization") ?? "";
    let uid: string | null = null;
    if (header.startsWith("Bearer ")) {
      try { adminDb(); uid = (await getAuth().verifyIdToken(header.slice(7))).uid; } catch { uid = null; }
    }
    const key = visitorKey(uid, body?.visitorId);
    if (key) {
      const client = detectClient(request.headers.get("user-agent"), request.headers.get("x-ileotaku-client"));
      sweepScheduledSoon(adminDb());
      await recordPresence(adminDb(), { key, uid, client, appVersion: cleanVersion(body?.appVersion) ?? (client === "app" ? appVersionFromAgent(request.headers.get("user-agent")) : null) }).catch(() => false);
    }
    return new Response(null, { status: 204 });
  });
}

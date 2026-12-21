import "server-only";
import { adminDb, authenticate, handle } from "@/lib/server/firebaseAdmin";
import { releaseDueFor, sendScheduledNow } from "@/lib/server/scheduledMessages";
import { sweepScheduledSoon } from "@/lib/server/dueSweep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * With an id: the sender's "Send now". Without one: delivers anything already due to or from the
 * caller, so opening the app never waits for the next scheduled run.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const db = adminDb();
    sweepScheduledSoon(db);
    const sent = body.id !== undefined ? (await sendScheduledNow(db, caller.uid, body.id) ? 1 : 0) : await releaseDueFor(db, caller.uid);
    return Response.json({ sent }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

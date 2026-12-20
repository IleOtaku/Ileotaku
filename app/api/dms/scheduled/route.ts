import "server-only";
import { adminDb, authenticate, handle } from "@/lib/server/firebaseAdmin";
import { cancelScheduled, listScheduled, publicItem, scheduleMessage } from "@/lib/server/scheduledMessages";
import { platinumActiveNow } from "@/lib/earlyAccess";
import { MEMBERSHIP_LIMITS, obaActiveNow } from "@/lib/oba";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { headers: { "Cache-Control": "private, no-store" } };

/** Your scheduled messages, optionally for one conversation. */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const conversationId = new URL(request.url).searchParams.get("conversationId") ?? undefined;
    const items = await listScheduled(adminDb(), caller.uid, conversationId);
    return Response.json({ items: items.map(publicItem) }, noStore);
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const tier = obaActiveNow(caller.profile) ? "oba" : platinumActiveNow(caller.profile) ? "platinum" : "free";
    const item = await scheduleMessage(adminDb(), caller.uid, body, Date.now(), MEMBERSHIP_LIMITS[tier].scheduled);
    return Response.json({ item: publicItem(item) }, noStore);
  });
}

export async function DELETE(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    await cancelScheduled(adminDb(), caller.uid, new URL(request.url).searchParams.get("id"));
    return Response.json({ success: true }, noStore);
  });
}

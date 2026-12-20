import { adminDb, authenticate, handle } from "@/lib/server/firebaseAdmin";
import { getDailyBroadcast, setDailyBroadcast } from "@/lib/server/dailyBroadcast";

export const dynamic = "force-dynamic";

/** GET: whether the daily broadcast is on. POST { enabled }: a Super Admin turns it on or off. */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, "super");
    return Response.json({ success: true, ...(await getDailyBroadcast(adminDb())) });
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "super");
    const body = (await request.json().catch(() => ({}))) as { enabled?: unknown };
    const state = await setDailyBroadcast(adminDb(), {
      uid: caller.uid,
      displayName: typeof caller.profile.displayName === "string" ? caller.profile.displayName : undefined,
      isSuperAdmin: true,
    }, body.enabled);
    return Response.json({ success: true, ...state });
  });
}

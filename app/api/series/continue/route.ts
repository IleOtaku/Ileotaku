import { NextResponse } from "next/server";
import { adminDb, authenticate, handle } from "@/lib/server/firebaseAdmin";
import { continueWatching } from "@/lib/server/shortSeries";

export const dynamic = "force-dynamic";

/** GET (signed in) → series you started and haven't finished, or that have new parts. */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const items = await continueWatching(adminDb(), caller.uid);
    return NextResponse.json({ success: true, items }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

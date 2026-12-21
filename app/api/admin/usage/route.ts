import { NextResponse } from "next/server";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { usageReport } from "@/lib/server/usageMetrics";

export const dynamic = "force-dynamic";

/** GET → app vs website usage for the admin Usage tab. Any admin may read it: counts only. */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Admins only.");
    return NextResponse.json({ success: true, report: await usageReport(adminDb()) });
  });
}

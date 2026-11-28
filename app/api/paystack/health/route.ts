import { NextResponse } from "next/server";
import { authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

/** GET → whether Paystack's API is reachable with our key. Admins only; returns no Paystack data.
 * (Replaces the old unauthenticated /api/paystack/verify, which echoed full transaction details —
 * customer email and card metadata — for any reference.) */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Admins only.");
    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) return NextResponse.json({ success: true, configured: false, reachable: false });
    const started = Date.now();
    try {
      const res = await fetch("https://api.paystack.co/bank?country=nigeria&perPage=1", {
        headers: { Authorization: `Bearer ${secret}` }, cache: "no-store", signal: AbortSignal.timeout(8000),
      });
      return NextResponse.json({ success: true, configured: true, reachable: res.ok, httpStatus: res.status, ms: Date.now() - started });
    } catch {
      return NextResponse.json({ success: true, configured: true, reachable: false, ms: Date.now() - started });
    }
  });
}

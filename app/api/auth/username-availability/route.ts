import "server-only";
import { adminDb, handle } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Handle checks for signed-out registrations. Returns only availability, not user data. */
export async function GET(request: Request) {
  return handle(async () => {
    const input = new URL(request.url).searchParams.get("username") ?? "";
    const username = input.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username))
      return Response.json({ available: false }, { headers: { "Cache-Control": "no-store" } });
    const snap = await adminDb().collection("handles").doc(username).get();
    return Response.json({ available: !snap.exists }, { headers: { "Cache-Control": "no-store" } });
  });
}

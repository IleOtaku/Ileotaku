import { getAuth } from "firebase-admin/auth";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { settlePaystackReference, SettlementError } from "@/lib/server/settlePaystackCharge";
import { recordSignal } from "@/lib/server/antiCheat";

export const dynamic = "force-dynamic";

/** The browser can settle a charge promptly, but this is not the only path:
 * Paystack's signed charge.success webhook independently retries settlement
 * if a user closes the tab or loses their connection after being charged. */
export async function POST(request: Request) {
  let body: { idToken?: string; reference?: string };
  try { body = await request.json(); } catch {
    return Response.json({ success: false, message: "Invalid request." }, { status: 400 });
  }
  if (typeof body.idToken !== "string" || typeof body.reference !== "string" || !body.reference) {
    return Response.json({ success: false, message: "Missing payment details." }, { status: 400 });
  }
  let uid: string;
  try {
    adminDb();
    uid = (await getAuth().verifyIdToken(body.idToken)).uid;
  } catch {
    return Response.json({ success: false, message: "Sign in again to verify your payment." }, { status: 401 });
  }
  try {
    const result = await settlePaystackReference(uid, body.reference);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof SettlementError && e.cheat) {
      await recordSignal(uid, e.cheat === "unknown_product" ? "tampered_request" : "payment_fraud", {
        route: "paystack/settle", detail: `${e.cheat} ${body.reference.slice(0, 60)}`,
      });
    }
    if (e instanceof SettlementError)
      return Response.json({ success: false, message: e.message }, { status: e.status });
    console.error("[paystack settle]", e);
    return Response.json({ success: false, message: "We could not finish crediting this payment. Contact support with its reference." }, { status: 500 });
  }
}

import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { monetizationRef, monetizationStatus } from "@/lib/server/monetization";
import {
  MONETIZATION_MIN_ACCOUNT_DAYS, MONETIZATION_MIN_AUDIENCE, MONETIZATION_MIN_FOLLOWERS, isStaffCreator,
} from "@/lib/monetization";

export const dynamic = "force-dynamic";

const thresholds = {
  accountDays: MONETIZATION_MIN_ACCOUNT_DAYS, followers: MONETIZATION_MIN_FOLLOWERS, audience: MONETIZATION_MIN_AUDIENCE,
};

/** GET → the caller's monetisation status and checklist (lib/monetization.ts). */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const status = await monetizationStatus(adminDb(), caller.uid, caller.profile);
    return Response.json({
      active: status.active, eligible: status.eligible, revoked: status.revoked, staff: isStaffCreator(caller.profile),
      checks: status.checks, since: status.record?.since ?? null,
      reason: status.revoked ? status.record?.reason ?? null : null, thresholds,
    }, { headers: { "Cache-Control": "no-store" } });
  });
}

/** POST { agree: true } → turns monetisation on once every check passes. Re-checked here, never trusted. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = (await request.json().catch(() => ({}))) as { agree?: unknown };
    if (body.agree !== true) throw new HttpError(400, "Accept the Creator Agreement to turn on monetisation.");
    const db = adminDb();
    const status = await monetizationStatus(db, caller.uid, caller.profile);
    if (status.active) return Response.json({ success: true, active: true });
    if (status.revoked) throw new HttpError(403, "Monetisation was removed by an administrator. Contact support to appeal.");
    if (!status.eligible) {
      const missing = status.checks.filter((c) => !c.met).map((c) => c.label);
      throw new HttpError(403, "Not eligible yet: " + missing.join("; ") + ".");
    }
    const now = new Date().toISOString();
    const batch = db.batch();
    batch.set(monetizationRef(db, caller.uid), {
      status: "active", since: now, grantedBy: "self", agreedAt: now,
      evidence: status.evidence, updatedAt: now,
    });
    // Display copy for the UI; server checks always read the record above.
    batch.update(db.collection("users").doc(caller.uid), { monetized: true, monetizedAt: now });
    batch.set(db.collection("monetizationAudit").doc(), { targetUid: caller.uid, actorUid: caller.uid, action: "self_enable", evidence: status.evidence, timestamp: now });
    await batch.commit();
    return Response.json({ success: true, active: true });
  });
}

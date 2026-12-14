import { randomInt } from "node:crypto";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { REFERRAL_SPINS, spinReferral, syncReferralSpins } from "@/lib/server/referralRoulette";
import { ROULETTE_TOTAL_WEIGHT } from "@/lib/referralRoulette";
import { assertNotOnHold, flagForgedBody } from "@/lib/server/antiCheat";

export const dynamic = "force-dynamic";

/**
 * GET — the caller's referral roulette: spins for invited friends who bought Platinum or Oba
 * (pending until the payment clears, then ready, then spun), and their pass end. Opening this is
 * also what unlocks cleared spins; nothing runs on a schedule.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const db = adminDb();
    await syncReferralSpins(db, caller.uid);
    const [spinsSnap, claimsCount] = await Promise.all([
      db.collection(REFERRAL_SPINS).where("referrerUid", "==", caller.uid).limit(500).get(),
      db.collection("referralClaims").where("referrerUid", "==", caller.uid).count().get(),
    ]);
    const spins = spinsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown> & { id: string });
    const friends = spins.length
      ? await db.getAll(...spins.map((s) => db.collection("users").doc(String(s.refereeUid))))
      : [];
    const names = new Map(friends.map((f) => [f.id, f.exists ? f.data()! : {}]));
    const order = { ready: 0, pending: 1, spun: 2, void: 3 } as Record<string, number>;
    const list = spins
      .map((s) => {
        const friend = names.get(String(s.refereeUid)) ?? {};
        return {
          id: s.id,
          status: s.status,
          friendName: typeof friend.displayName === "string" ? friend.displayName : "A friend",
          friendHandle: typeof friend.handle === "string" ? friend.handle : "",
          unlocksAt: s.unlocksAt ?? null,
          prizeLabel: s.prizeLabel ?? null,
          passUntil: s.passUntil ?? null,
          spunAt: s.spunAt ?? null,
          voidReason: s.voidReason ?? null,
        };
      })
      .sort((a, b) => (order[String(a.status)] ?? 9) - (order[String(b.status)] ?? 9)
        || String(a.unlocksAt).localeCompare(String(b.unlocksAt)));
    const fresh = await db.collection("users").doc(caller.uid).get();
    return Response.json({
      spins: list,
      invited: claimsCount.data().count,
      passUntil: fresh.data()?.platinumPassUntil ?? null,
    });
  });
}

/** POST { spinId } — uses one ready spin. The prize is drawn here, never in the browser. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    assertNotOnHold(caller.profile);
    const body = (await request.json().catch(() => ({}))) as { spinId?: unknown };
    // The prize is drawn here; a request naming one came from a modified client.
    await flagForgedBody(caller.uid, body, "referrals/rewards");
    if (typeof body.spinId !== "string") throw new HttpError(400, "Invalid spin.");
    const outcome = await spinReferral(adminDb(), caller.uid, body.spinId, randomInt(0, ROULETTE_TOTAL_WEIGHT));
    return Response.json({ success: true, ...outcome });
  });
}

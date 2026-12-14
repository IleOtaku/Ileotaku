import { getAuth } from "firebase-admin/auth";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

/**
 * POST { referralCode } — records which account invited this new account (once, within 7 days of
 * signup). Real-money economy: referrals are attribution only and never mint coins.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = (await request.json().catch(() => ({}))) as { referralCode?: unknown };
    if (typeof body.referralCode !== "string") throw new HttpError(400, "Invalid referral code.");
    const code = body.referralCode.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,40}$/.test(code)) throw new HttpError(400, "Invalid referral code.");

    const db = adminDb();
    // A referral belongs to a newly created account, never to an arbitrary
    // pre-existing signed-in account that discovers someone's promotional link.
    const authUser = await getAuth().getUser(caller.uid);
    const joinedAt = Date.parse(authUser.metadata.creationTime);
    if (!Number.isFinite(joinedAt) || Date.now() - joinedAt > SEVEN_DAYS)
      throw new HttpError(403, "A referral can only be added during the first 7 days after signup.");

    const codeRecord = await db.collection("referralCodes").doc(code).get();
    let referrerUid = codeRecord.exists ? codeRecord.data()?.uid : null;
    if (!referrerUid) {
      // Backward compatibility for pre-existing handle/random-code users.
      const legacy = await db.collection("users").where("referralCode", "==", code).limit(2).get();
      if (legacy.size !== 1) throw new HttpError(404, "Referral code not found.");
      referrerUid = legacy.docs[0].id;
    }
    if (referrerUid === caller.uid) throw new HttpError(400, "You cannot refer yourself.");
    if (typeof referrerUid !== "string" || !referrerUid) throw new HttpError(404, "Referrer not found.");

    const newUserRef = db.collection("users").doc(caller.uid);
    const referrerRef = db.collection("users").doc(referrerUid);
    const claimRef = db.collection("referralClaims").doc(caller.uid);
    const outcome = await db.runTransaction(async tx => {
      const [claimSnap, referrerSnap, newUserSnap] = await Promise.all([
        tx.get(claimRef), tx.get(referrerRef), tx.get(newUserRef),
      ]);
      if (claimSnap.exists) return { credited: false, alreadyApplied: true };
      if (!referrerSnap.exists || !newUserSnap.exists)
        throw new HttpError(404, "Account not found.");
      const referrer = referrerSnap.data()!;
      const newcomer = newUserSnap.data()!;
      if (String(referrer.referralCode ?? "").toUpperCase() !== code)
        throw new HttpError(409, "This referral code is no longer valid.");
      if (newcomer.referredBy && newcomer.referredBy !== referrerUid)
        throw new HttpError(409, "This account has already joined through a different referral.");
      const stats = referrer.referralStats ?? {};
      const referred: string[] = Array.isArray(stats.referred) ? stats.referred : [];
      // Legacy referrals may already have been paid without a claim doc.
      // Never pay the same referrer/newcomer pair again during migration.
      if (referred.includes(caller.uid)) {
        tx.create(claimRef, { newUid: caller.uid, referrerUid, code, legacy: true, createdAt: new Date().toISOString() });
        tx.update(newUserRef, { referredBy: referrerUid });
        return { credited: false, alreadyApplied: true };
      }
      const now = new Date().toISOString();
      const oldCount = Number(referrer.referralCount ?? 0);
      // When the friend joined (from Firebase Auth): their Platinum purchase must come within
      // REFERRAL_PURCHASE_WINDOW_DAYS of it for the referrer to get a roulette spin.
      tx.create(claimRef, { newUid: caller.uid, referrerUid, code, createdAt: now, refereeJoinedAt: new Date(joinedAt).toISOString() });
      tx.update(referrerRef, {
        referralStats: { referred: [...referred, caller.uid], totalCoins: Number(stats.totalCoins ?? 0) },
        referralCount: Math.max(referred.length, Number.isFinite(oldCount) ? oldCount : 0) + 1,
      });
      tx.update(newUserRef, { referredBy: referrerUid });
      return { credited: false, recorded: true, alreadyApplied: false };
    });
    return Response.json({ success: true, ...outcome });
  });
}

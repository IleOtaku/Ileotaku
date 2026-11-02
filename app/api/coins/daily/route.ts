import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { ROULETTE_SEGMENT_VALUES } from "@/lib/catalog";
import { coinWalletPatch, creditBonusCoins } from "@/lib/server/coinWallet";

export const dynamic = "force-dynamic";

const todayKey = (date: Date) => date.toISOString().slice(0, 10);
const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** Atomic once-a-day roulette and a streak backed by today's recorded chapter activity.
 * All monetary values and the winning segment are chosen on the server.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const body = (await request.json().catch(() => ({}))) as { action?: string };
    if (body.action !== "roulette" && body.action !== "streak") {
      throw new HttpError(400, "Invalid daily reward.");
    }

    const db = adminDb();
    const userRef = db.collection("users").doc(caller.uid);
    const now = new Date();
    const today = todayKey(now);
    const yesterday = todayKey(new Date(now.getTime() - 86_400_000));

    if (body.action === "streak") {
      // Reward claims require a distinct chapter-delivery receipt minted by
      // the authenticated chapter-content API, never client-editable history.
      const receipts = userRef.collection("chapterReceipts");
      const [newToday, rereadToday] = await Promise.all([
        receipts.where("deliveredAt", ">=", today + "T00:00:00.000Z").limit(1).get(),
        receipts.where("lastDeliveredAt", ">=", today + "T00:00:00.000Z").limit(1).get(),
      ]);
      if (newToday.empty && rereadToday.empty)
        throw new HttpError(403, "Read a chapter today before claiming your streak.");
    }

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists) throw new HttpError(404, "Account not found.");
      const profile = snap.data()!;
      if (profile.isBanned === true) throw new HttpError(403, "This account cannot claim rewards.");
      const balance = Number(profile.coins ?? 0);
      if (!Number.isFinite(balance) || balance < 0) throw new HttpError(409, "Invalid coin balance.");
      const at = now.toISOString();

      if (body.action === "roulette") {
        if (profile.lastRouletteSpin === today) {
          return { status: "already_spun" as const };
        }
        const segmentIndex = randomInt(ROULETTE_SEGMENT_VALUES.length);
        const coins = ROULETTE_SEGMENT_VALUES[segmentIndex];
        const walletAfter = creditBonusCoins(profile, coins);
        const nextBalance = walletAfter.total;
        tx.update(userRef, { ...coinWalletPatch(walletAfter), lastRouletteSpin: today });
        tx.create(userRef.collection("transactions").doc(), {
          userId: caller.uid, type: "reward", category: "roulette", amount: coins,
          balanceAfter: nextBalance, description: "Daily roulette spin",
          serverVerified: true, createdAt: at,
        });
        return { status: "spun" as const, coins, balance: nextBalance, segmentIndex };
      }

      const priorDays = isStringList(profile.streakDays) ? profile.streakDays : [];
      if (priorDays.includes(today)) {
        return { streakCount: priorDays.length, bonusAwarded: 0, alreadyClaimedToday: true };
      }
      const consecutive = priorDays.includes(yesterday);
      const streakDays = consecutive ? [...priorDays, today] : [today];
      const streakCount = streakDays.length;
      const bonusAwarded = streakCount === 7 ? 10 : streakCount === 30 ? 50 : 0;
      const walletAfter = bonusAwarded > 0 ? creditBonusCoins(profile, bonusAwarded) : null;
      const nextBalance = walletAfter?.total ?? balance;
      tx.update(userRef, {
        streakDays, ...(walletAfter ? coinWalletPatch(walletAfter) : {}),
      });
      if (bonusAwarded > 0) {
        tx.create(userRef.collection("transactions").doc(), {
          userId: caller.uid, type: "reward", category: "streak", amount: bonusAwarded,
          balanceAfter: nextBalance, description: `${streakCount}-day reading streak bonus`,
          serverVerified: true, createdAt: at,
        });
      }
      return { streakCount, bonusAwarded, alreadyClaimedToday: false };
    });

    return NextResponse.json(result);
  });
}

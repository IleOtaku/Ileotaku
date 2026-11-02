import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { coinWalletPatch, creditBonusCoins } from "@/lib/server/coinWallet";

export const dynamic = "force-dynamic";

// Only payout claims (not the reading UI's progress records) live under this path.
// Both daily and completion rewards are idempotent by stable claim IDs.
const monthlyMilestones = [
  { at: 5, reward: 5 },
  { at: 10, reward: 10 },
  { at: 20, reward: 50 },
  { at: 50, reward: 200 },
] as const;

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = (await request.json().catch(() => ({}))) as {
      action?: "monthly_challenge" | "series_completion";
      workId?: string;
    };
    if (body.action !== "monthly_challenge" && body.action !== "series_completion")
      throw new HttpError(400, "Invalid reading reward.");
    if (body.action === "series_completion" &&
      (typeof body.workId !== "string" || !/^[A-Za-z0-9_-]{1,150}$/.test(body.workId))) {
      throw new HttpError(400, "Invalid series.");
    }
    const db = adminDb();
    const userRef = db.collection("users").doc(caller.uid);
    const month = new Date().toISOString().slice(0, 7);
    const challengeId = "monthly_" + month;
    const progressRef = body.action === "monthly_challenge"
      ? db.collection("challenges").doc(caller.uid).collection("entries").doc(challengeId)
      : userRef.collection("seriesProgress").doc(body.workId!);
    const seriesRef = body.action === "series_completion"
      ? db.collection("publishedSeries").doc(body.workId!) : null;

    // Server-written chapter-delivery receipts cannot be forged with the
    // Firebase browser SDK. They provide a second check independent of the
    // user's client-written challenge/progress counters.
    const proofQuery = db.collection("users").doc(caller.uid).collection("chapterReceipts");
    const proofSnapshot = body.action === "monthly_challenge"
      ? await proofQuery.where("month", "==", month).get()
      : await proofQuery.where("workId", "==", body.workId!).get();
    const proofCount = proofSnapshot.size;

    const result = await db.runTransaction(async tx => {
      const [userSnap, progressSnap, seriesSnap] = await Promise.all([
        tx.get(userRef), tx.get(progressRef), seriesRef ? tx.get(seriesRef) : Promise.resolve(null),
      ]);
      if (!userSnap.exists) throw new HttpError(403, "Account not found.");
      const user = userSnap.data()!;
      if (user.isBanned === true) throw new HttpError(403, "Account can't claim rewards.");
      if (!progressSnap.exists) return { success: true, rewarded: 0 };
      const progress = progressSnap.data()!;
      const balance = user.coins;
      if (typeof balance !== "number" || !Number.isFinite(balance) || balance < 0) {
        throw new HttpError(409, "Invalid coin balance.");
      }

      const pending: { ref: FirebaseFirestore.DocumentReference; coins: number }[] = [];
      if (body.action === "monthly_challenge") {
        // Monthly challenge client progress can be forged in the current reader
        // architecture. Limit the possible reward to fixed monthly tiers, never
        // trust reward/target values from a client-written challenge document.
        const platinumEver = user.isFounder === true || user.isAdmin === true ||
          (typeof user.platinumTier === "string" && user.platinumTier !== "hourly");
        const target = progress.target === 50 && platinumEver ? 50 : 20;
        const completed = progress.completed === true && Number(progress.current) >= target;
        const current = Number.isFinite(progress.current) ? progress.current : 0;
        for (const m of monthlyMilestones) {
          if (m.at >= target || current < m.at || proofCount < m.at) continue;
          pending.push({ ref: userRef.collection("rewardClaims").doc(challengeId + "_milestone_" + m.at), coins: m.reward });
        }
        if (completed && proofCount >= target) {
          pending.push({ ref: userRef.collection("rewardClaims").doc(challengeId + "_completion"), coins: target === 50 ? 200 : 50 });
        }
      } else {
        // One bonus per real published series, never an arbitrary user-supplied ID.
        if (!seriesSnap?.exists) return { success: true, rewarded: 0 };
        const series = seriesSnap.data()!;
        const chapterCount = Number(series.chapterCount);
        if (series.isClassic === true || series.isHidden === true ||
          !Number.isInteger(chapterCount) || chapterCount <= 0 ||
          progress.completed !== true || Number(progress.chaptersRead) < chapterCount ||
          proofCount < chapterCount) {
          return { success: true, rewarded: 0 };
        }
        pending.push({ ref: userRef.collection("rewardClaims").doc("series_" + body.workId!), coins: 10 });
      }
      const existing = await Promise.all(pending.map(item => tx.get(item.ref)));
      const newRewards = pending.filter((_item, i) => !existing[i].exists);
      if (newRewards.length === 0) return { success: true, rewarded: 0 };
      const amount = newRewards.reduce((sum, item) => sum + item.coins, 0);
      const walletAfter = creditBonusCoins(user, amount);
      const newBalance = walletAfter.total;
      const at = new Date().toISOString();
      tx.update(userRef, coinWalletPatch(walletAfter));
      for (const item of newRewards) {
        tx.create(item.ref, { coins: item.coins, claimedAt: at, serverVerified: true });
      }
      tx.create(userRef.collection("transactions").doc(), {
        userId: caller.uid, type: "reward", amount, balanceAfter: newBalance,
        description: body.action === "monthly_challenge" ? "Reading challenge reward" : "Completed a series",
        category: "streak", relatedMangaId: body.action === "series_completion" ? body.workId : null,
        serverVerified: true, createdAt: at,
      });
      return { success: true, rewarded: amount, balance: newBalance };
    });
    return Response.json(result);
  });
}

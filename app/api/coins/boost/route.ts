import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { BOOST_TIERS } from "@/lib/boostConfig";
import { calculateForYouScore } from "@/lib/forYouScore";
import { coinWalletPatch, readCoinWallet, spendPurchasedCoinWallet, coinSpendLedgerFields, coinWalletControlPatch, mergeCoinWalletProfile } from "@/lib/server/coinWallet";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = (await request.json().catch(() => ({}))) as { postId?: string; level?: number };
    if (!body.postId || !/^[A-Za-z0-9_-]{1,150}$/.test(body.postId) ||
      body.level !== 1 && body.level !== 2 && body.level !== 3) {
      throw new HttpError(400, "Invalid boost request.");
    }
    const tier = BOOST_TIERS[body.level];
    const db = adminDb();
    const userRef = db.collection("users").doc(caller.uid);
    const walletControlRef = db.collection("coinWalletControls").doc(caller.uid);
    const postRef = db.collection("creatorFeed").doc(body.postId);
    const result = await db.runTransaction(async tx => {
      const [userSnap, walletControlSnap, postSnap] = await Promise.all([
        tx.get(userRef), tx.get(walletControlRef), tx.get(postRef),
      ]);
      if (!userSnap.exists || !postSnap.exists) throw new HttpError(404, "Account or post missing.");
      const profile = userSnap.data()!;
      const walletProfile = mergeCoinWalletProfile(profile, walletControlSnap.exists ? walletControlSnap.data() ?? {} : {});
      const post = postSnap.data()!;
      if (profile.isBanned === true) throw new HttpError(403, "Account cannot boost.");
      if (post.uid !== caller.uid) throw new HttpError(403, "You can only boost your own posts.");
      const balance = readCoinWallet(profile).paid;
      if (!Number.isFinite(balance) || balance < tier.cost)
        throw new HttpError(402, "Not enough Purchased Coins to boost this post.");
      const now = new Date();
      const until = new Date(now.getTime() + tier.hours * 3_600_000).toISOString();
      const forYouScore = calculateForYouScore({
        ...post, uid: caller.uid, likes: Array.isArray(post.likes) ? post.likes : [],
        commentCount: post.commentCount ?? 0, viewCount: post.viewCount ?? post.views ?? 0,
        watchTime: post.watchTime ?? 0, createdAt: post.createdAt ?? now.toISOString(),
        boostLevel: body.level, boostExpiresAt: until,
      } as Parameters<typeof calculateForYouScore>[0]);
      const walletAfter = spendPurchasedCoinWallet(walletProfile, tier.cost);
      const remaining = walletAfter.total;
      tx.update(userRef, coinWalletPatch(walletAfter));
      tx.set(walletControlRef, coinWalletControlPatch(walletAfter), { merge: true });
      tx.update(postRef, { boostLevel: body.level, boostExpiresAt: until, forYouScore });
      tx.create(userRef.collection("transactions").doc(), {
        userId: caller.uid, type: "spend", amount: -tier.cost,
        balanceAfter: remaining, description: tier.label + " on a feed post",
        category: "boost", ...coinSpendLedgerFields(walletAfter),
        serverVerified: true, createdAt: now.toISOString(),
      });
      return { success: true, balance: remaining };
    });
    return Response.json(result);
  });
}

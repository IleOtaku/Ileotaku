import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { coinWalletPatch, creditBonusCoins, readCoinWallet, spendPhantomCoinWallet, spendPurchasedCoinWallet } from "@/lib/server/coinWallet";

export const dynamic = "force-dynamic";

/** Coin purchases require server-checked prices, balance and atomic ownership grants. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const body = (await request.json().catch(() => ({}))) as {
      item?: "sticker_pack" | "visitor_reveal"; packId?: string;
    };
    if (body.item !== "sticker_pack" && body.item !== "visitor_reveal") {
      throw new HttpError(400, "Invalid purchase.");
    }
    if (body.item === "sticker_pack" &&
      (typeof body.packId !== "string" || !/^[A-Za-z0-9_-]{1,150}$/.test(body.packId))) {
      throw new HttpError(400, "Invalid sticker pack.");
    }
    const db = adminDb();
    const userRef = db.collection("users").doc(caller.uid);
    const walletControlRef = db.collection("coinWalletControls").doc(caller.uid);
    const packRef = body.item === "sticker_pack" ? db.collection("stickerPacks").doc(body.packId!) : null;
    const purchasedRef = packRef ? userRef.collection("stickerPacks").doc(packRef.id) : null;
    const visitorRef = userRef.collection("revealedVisitors").doc(caller.uid);

    const result = await db.runTransaction(async (tx) => {
      // Firestore transaction reads MUST precede all writes, including creator credits.
      const [userSnap, walletControlSnap, packSnap, purchasedSnap, visitorSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(walletControlRef),
        packRef ? tx.get(packRef) : Promise.resolve(null),
        purchasedRef ? tx.get(purchasedRef) : Promise.resolve(null),
        body.item === "visitor_reveal" ? tx.get(visitorRef) : Promise.resolve(null),
      ]);
      if (!userSnap.exists) throw new HttpError(403, "Account not found.");
      const user = userSnap.data()!;
      const walletProfile = { ...user, ...(walletControlSnap.exists ? walletControlSnap.data() : {}) };
      if (user.isBanned === true) throw new HttpError(403, "Account cannot purchase items.");
      const now = Date.now();

      let cost: number, description: string, category: string;
      let creatorRef = null;
      let creatorCredit = 0;
      if (body.item === "sticker_pack") {
        if (!packSnap?.exists || !packRef || !purchasedRef) throw new HttpError(404, "Pack not found.");
        const pack = packSnap.data()!;
        if (!(pack.isOfficial === true || pack.status === "approved")) throw new HttpError(404, "Pack unavailable.");
        if (purchasedSnap?.exists) return { success: true, alreadyOwned: true };
        cost = pack.price;
        if (!Number.isSafeInteger(cost) || cost <= 0 || cost > 100000) throw new HttpError(400, "Invalid pack price.");
        if (pack.creatorUid && !pack.isOfficial && pack.creatorUid !== caller.uid) {
          creatorRef = db.collection("users").doc(pack.creatorUid);
          creatorCredit = Math.round(cost * 0.7 * 10) / 10;
        }
        description = "Sticker pack: " + (typeof pack.name === "string" ? pack.name : packRef.id);
        category = "sticker_pack";
      } else {
        const until = typeof visitorSnap?.data()?.expiresAt === "string"
          ? new Date(visitorSnap.data()!.expiresAt).getTime() : 0;
        if (Number.isFinite(until) && until > now) return { success: true, alreadyOwned: true };
        cost = 10;
        description = "Reveal profile visitors for 24 hours";
        category = "profile_visitor_reveal";
      }
      const creatorSnap = creatorRef ? await tx.get(creatorRef) : null;
      const coinBalances = readCoinWallet(user);
      const available = body.item === "sticker_pack" ? coinBalances.bonus : coinBalances.paid;
      if (available < cost) {
        const currency = body.item === "sticker_pack" ? "Phantom Coins" : "Purchased Coins";
        throw new HttpError(402, `Not enough ${currency} for this purchase.`);
      }
      // Sticker packs are cosmetic inventory: they can only consume Phantom Coins.
      // Visitor reveals are a functional perk and require Purchased Coins.
      const walletAfter = body.item === "sticker_pack"
        ? spendPhantomCoinWallet(user, cost)
        : spendPurchasedCoinWallet(walletProfile, cost);
      const nextBalance = walletAfter.total;
      const nowIso = new Date(now).toISOString();
      tx.update(userRef, coinWalletPatch(walletAfter));
      if (body.item === "sticker_pack" && purchasedRef && packRef) {
        tx.create(purchasedRef, { addedAt: nowIso, purchasedWithCoins: cost });
        tx.update(packRef, { downloads: FieldValue.increment(1) });
      } else {
        tx.set(visitorRef, {
          revealedAt: nowIso,
          expiresAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
        });
      }
      tx.create(userRef.collection("transactions").doc(), {
        userId: caller.uid, type: "spend", amount: -cost, balanceAfter: nextBalance,
        description, category, cashEligibleCoins: walletAfter.paidSpent,
        serverVerified: true, createdAt: nowIso,
      });
      if (creatorRef && creatorSnap?.exists && creatorCredit > 0) {
        // Cosmetic sales never create creator cash earnings. Seller proceeds are Phantom Coins.
        const sellerWallet = creditBonusCoins(creatorSnap.data()!, creatorCredit);
        const credited = sellerWallet.total;
        tx.update(creatorRef, coinWalletPatch(sellerWallet));
        tx.create(creatorRef.collection("transactions").doc(), {
          userId: creatorRef.id, type: "reward", amount: creatorCredit,
          balanceAfter: credited, description: "Sticker pack sale",
          category: "sticker_sale",
          serverVerified: true, createdAt: nowIso,
        });
      }
      return { success: true, balance: nextBalance };
    });
    return Response.json(result);
  });
}

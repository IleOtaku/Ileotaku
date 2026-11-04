import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { NotificationType } from "@/types";
import { CREATOR_SPLITS } from "@/lib/earningsConfig";
import { coinWalletPatch, coinWalletControlPatch, creditMixedCoins, spendPurchasedCoinWallet, coinSpendLedgerFields, mergeCoinWalletProfile } from "@/lib/server/coinWallet";

export const dynamic = "force-dynamic";

/**
 * Error log bug: "Missing or insufficient permissions" on tipCreator, every single time. Root
 * cause — lib/payments.ts's old tipCreator() credited the RECIPIENT's coin balance with a plain
 * client-side updateDoc() on users/{toCreatorId}, executed under the SENDER's own auth — but
 * firestore.rules' users/{uid} update rule only lets an account write its OWN document (plus a
 * narrow followers/following carve-out for the follow graph). That write was structurally
 * guaranteed to fail: the sender's own balance got deducted, then the very next write threw,
 * so the creator never actually received their share and neither side got a transaction record.
 *
 * A client-writable "credit someone else's coins" rule isn't safe to add (any signed-in user
 * could set their OWN or anyone else's balance to whatever they want) — this needs real
 * server-side authority instead, matching this app's existing pattern of moving anything
 * cross-user-and-sensitive into a Vercel serverless function backed by firebase-admin
 * (app/api/notifications/send/route.ts). The idToken is verified server-side via
 * getAuth().verifyIdToken() so a caller can never claim to be someone else's `fromUserId` — the
 * one thing a bare client Firestore rule would otherwise have protected against.
 *
 * Requires FIREBASE_SERVICE_ACCOUNT (same as the notifications-send route) in the server
 * environment.
 */
export async function POST(request: Request) {
  const { idToken, toCreatorId, coins, mangaId, postId } = await request.json();

  const tipCoins = typeof coins === "number" && Number.isFinite(coins) ? Math.round(coins * 100) / 100 : 0;
  if (!idToken || !toCreatorId || tipCoins <= 0) {
    return Response.json({ success: false, message: "Invalid tip request." }, { status: 400 });
  }

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!serviceAccountJson) {
    return Response.json(
      { success: false, message: "FIREBASE_SERVICE_ACCOUNT is not configured." },
      { status: 500 }
    );
  }
  if (!getApps().length) {
    initializeApp({ credential: cert(JSON.parse(serviceAccountJson)) });
  }

  let fromUserId: string;
  try {
    fromUserId = (await getAuth().verifyIdToken(idToken)).uid;
  } catch {
    return Response.json({ success: false, message: "Your session has expired — please sign in again." }, { status: 401 });
  }

  if (fromUserId === toCreatorId) {
    return Response.json({ success: false, message: "You can't tip yourself." }, { status: 400 });
  }

  const db = getFirestore();
  const senderRef = db.collection("users").doc(fromUserId);
  const walletControlRef = db.collection("coinWalletControls").doc(fromUserId);
  const creatorRef = db.collection("users").doc(toCreatorId);
  const creatorWalletControlRef = db.collection("coinWalletControls").doc(toCreatorId);
  const postRef = postId ? db.collection("creatorFeed").doc(postId) : null;

  try {
    const result = await db.runTransaction(async (tx) => {
      // Every read in a Firestore transaction must happen before any write — postSnap included,
      // even though its own write (tipCount) is conditional on it existing.
      const [senderSnap, walletControlSnap, creatorSnap, creatorWalletControlSnap, postSnap] = await Promise.all([
        tx.get(senderRef),
        tx.get(walletControlRef),
        tx.get(creatorRef),
        tx.get(creatorWalletControlRef),
        postRef ? tx.get(postRef) : Promise.resolve(null),
      ]);
      if (!senderSnap.exists) throw new Error("SENDER_NOT_FOUND");
      if (!creatorSnap.exists) throw new Error("CREATOR_NOT_FOUND");

      const sender = senderSnap.data()!;
      const senderWalletProfile = mergeCoinWalletProfile(sender, walletControlSnap.exists ? walletControlSnap.data() ?? {} : {});
      const creator = creatorSnap.data()!;
      const creatorWalletProfile = mergeCoinWalletProfile(creator, creatorWalletControlSnap.exists ? creatorWalletControlSnap.data() ?? {} : {});
      const senderWallet = spendPurchasedCoinWallet(senderWalletProfile, tipCoins);
      const creatorShare = Math.round(senderWallet.paidSpent * CREATOR_SPLITS.tips * 100) / 100;
      const transferredPricedCoins = Math.min(creatorShare, Math.round(senderWallet.pricedPaidSpent * CREATOR_SPLITS.tips * 100) / 100);
      const pricedTransferRatio = senderWallet.pricedPaidSpent > 0
        ? transferredPricedCoins / senderWallet.pricedPaidSpent
        : 0;
      const transferredCostBasisNGN = transferredPricedCoins > 0
        ? Math.round(senderWallet.costBasisSpentNGN * pricedTransferRatio * 100) / 100
        : 0;
      const creatorWallet = creditMixedCoins(creatorWalletProfile, creatorShare, creatorShare, transferredPricedCoins, transferredCostBasisNGN);
      const senderBalance = senderWallet.total;
      const creatorBalance = creatorWallet.total;

      tx.update(senderRef, coinWalletPatch(senderWallet));
      tx.set(walletControlRef, coinWalletControlPatch(senderWallet), { merge: true });
      tx.update(creatorRef, coinWalletPatch(creatorWallet));
      tx.set(creatorWalletControlRef, coinWalletControlPatch(creatorWallet), { merge: true });

      // Missing Features sprint, Part 8: tipping on feed posts — a post-scoped tip also bumps
      // that post's own visible tip counter, inside the same transaction as the money movement.
      if (postRef && postSnap?.exists) {
        tx.update(postRef, { tipCount: (postSnap.data()?.tipCount ?? 0) + tipCoins });
      }

      const now = new Date().toISOString();
      tx.set(senderRef.collection("transactions").doc(), {
        userId: fromUserId,
        type: "spend",
        amount: -tipCoins,
        balanceAfter: senderBalance,
        description: `Tipped ${creator.displayName ?? "a creator"}`,
        category: "tip",
        ...coinSpendLedgerFields(senderWallet),
        serverVerified: true,
        ...(mangaId ? { relatedMangaId: mangaId } : {}),
        createdAt: now,
      });
      tx.set(creatorRef.collection("transactions").doc(), {
        userId: toCreatorId,
        type: "reward",
        amount: creatorShare,
        balanceAfter: creatorBalance,
        description: `Tip received from ${sender.displayName ?? "a reader"}`,
        category: "tip",
        // V2 tips transfer existing Purchased Coin value; receipt itself is not
        // a second creator payout. A later qualifying spend can generate earnings.
        tipAccountingVersion: 2,
        coinAccountingVersion: 2,
        transferredPurchasedCoins: creatorShare,
        transferredPricedPurchasedCoins: transferredPricedCoins,
        transferredCostBasisNGN,
        paidCoinsCredited: creatorShare,
        bonusCoinsCredited: 0,
        pricedPaidCoinsCredited: transferredPricedCoins,
        paidCoinCostBasisNGNCredited: transferredCostBasisNGN,
        cashEligibleCoins: transferredPricedCoins,
        cashEligibleValueNGN: transferredCostBasisNGN,
        serverVerified: true,
        ...(mangaId ? { relatedMangaId: mangaId } : {}),
        createdAt: now,
      });

      return { senderDisplayName: sender.displayName as string | undefined };
    });

    // Best-effort notification — never blocks the tip itself.
    try {
      await db.collection("users").doc(toCreatorId).collection("notifications").add({
        type: NotificationType.COINS_RECEIVED,
        title: "You got tipped!",
        body: postId
          ? `${result.senderDisplayName ?? "Someone"} tipped you ${tipCoins} coins on your post!`
          : `${result.senderDisplayName ?? "Someone"} tipped you ${tipCoins} coins.`,
        actionURL: postId ? `/feed/${postId}` : "/profile",
        isRead: false,
        createdAt: new Date().toISOString(),
      });
    } catch {
      // Non-fatal.
    }

    return Response.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN";
    const locked = message.includes("temporarily locked while a Paystack refund");
    const friendly = locked
      ? message
      : message === "INSUFFICIENT_PAID_BALANCE"
        ? "Not enough Purchased Coins for this tip. Phantom Coins cannot be tipped."
        : message === "CREATOR_NOT_FOUND"
          ? "This creator isn't set up to receive tips yet."
          : "Couldn't complete the tip. Please try again.";
    return Response.json({ success: false, message: friendly }, { status: locked ? 423 : 400 });
  }
}

import { onCheatHold } from "@/lib/antiCheat";
import { antiCheatGate, flagForgedBody, recordSignal } from "@/lib/server/antiCheat";
import { getAuth } from "firebase-admin/auth";
import { NotificationType } from "@/types";
import { CREATOR_SHARE_BPS, periodKeyOf } from "@/lib/earningsConfig";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { coinWalletPatch, coinWalletControlPatch, spendPurchasedCoinWallet, coinSpendLedgerFields, mergeCoinWalletProfile } from "@/lib/server/coinWallet";
import { earnsMoney, postEntryInTransaction } from "@/lib/server/creatorLedger";
import { profileWithMonetization } from "@/lib/server/monetization";
import { coinBreakdownRefs, ngnToKobo, shareOfKobo } from "@/lib/server/ledgerMath";
import { pushNotice } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";

const MAX_TIP_COINS = 10_000;

/**
 * Tip a creator with Purchased Coins (server-authoritative; the caller's uid comes from a verified
 * ID token, never the body).
 *
 * Economics (tipAccountingVersion 3): the creator earns CREATOR_SHARE_BPS.tip (85%) of the verified
 * NGN cost basis of the coins sent, posted straight to their withdrawable creator ledger in the same
 * transaction as the tipper's spend. The creator does NOT also receive spendable coins — that
 * would pay the same naira twice. Coins with no verified cost basis (legacy, pre-provenance
 * balances) cannot create cash.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    idToken?: unknown; toCreatorId?: unknown; coins?: unknown; mangaId?: unknown; postId?: unknown;
  };
  const header = request.headers.get("authorization") ?? "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7) : body.idToken;
  const toCreatorId = typeof body.toCreatorId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(body.toCreatorId) ? body.toCreatorId : "";
  const mangaId = typeof body.mangaId === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(body.mangaId) ? body.mangaId : undefined;
  const postId = typeof body.postId === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(body.postId) ? body.postId : undefined;
  const tipCoins = typeof body.coins === "number" && Number.isInteger(body.coins) ? body.coins : 0;

  if (typeof idToken !== "string" || !idToken || !toCreatorId || tipCoins < 1 || tipCoins > MAX_TIP_COINS) {
    return Response.json({ success: false, message: "Invalid tip request." }, { status: 400 });
  }

  let db: ReturnType<typeof adminDb>;
  let fromUserId: string;
  try {
    db = adminDb();
    fromUserId = (await getAuth().verifyIdToken(idToken)).uid;
  } catch {
    return Response.json({ success: false, message: "Your session has expired — please sign in again." }, { status: 401 });
  }
  if (fromUserId === toCreatorId) {
    await recordSignal(fromUserId, "economy_exploit", { route: "tip-creator", detail: "tip to self" }, db);
    return Response.json({ success: false, message: "You can't tip yourself." }, { status: 400 });
  }

  const gate = await antiCheatGate(fromUserId, "tip", "tip-creator");
  if (gate) return gate;
  await flagForgedBody(fromUserId, body, "tip-creator", ["coins"]);
  const senderRef = db.collection("users").doc(fromUserId);
  const walletControlRef = db.collection("coinWalletControls").doc(fromUserId);
  const creatorRef = db.collection("users").doc(toCreatorId);
  const postRef = postId ? db.collection("creatorFeed").doc(postId) : null;

  try {
    const result = await db.runTransaction(async (tx) => {
      const [senderSnap, walletControlSnap, creatorSnap, postSnap] = await Promise.all([
        tx.get(senderRef),
        tx.get(walletControlRef),
        tx.get(creatorRef),
        postRef ? tx.get(postRef) : Promise.resolve(null),
      ]);
      if (!senderSnap.exists) throw new Error("SENDER_NOT_FOUND");
      if (!creatorSnap.exists) throw new Error("CREATOR_NOT_FOUND");
      const sender = senderSnap.data()!;
      // Creators earn only once monetisation is on (lib/monetization.ts); read the server record.
      const creator = (await profileWithMonetization(db, toCreatorId, creatorSnap.data(), tx))!;
      if (sender.isBanned === true || onCheatHold(sender)) throw new Error("SENDER_BLOCKED");
      if (!earnsMoney(creator) || creator.isBanned === true) throw new Error("CREATOR_NOT_ELIGIBLE");

      const senderWallet = spendPurchasedCoinWallet(
        mergeCoinWalletProfile(sender, walletControlSnap.exists ? walletControlSnap.data() ?? {} : {}),
        tipCoins,
      );
      const creatorEarningKobo = shareOfKobo(ngnToKobo(senderWallet.netBasisSpentNGN), CREATOR_SHARE_BPS.tip);

      const now = new Date().toISOString();
      const senderTxRef = senderRef.collection("transactions").doc();
      const ledgerEntryId = `tip_${senderTxRef.id}`;

      tx.update(senderRef, coinWalletPatch(senderWallet));
      tx.set(walletControlRef, coinWalletControlPatch(senderWallet), { merge: true });
      if (postRef && postSnap?.exists) {
        tx.update(postRef, { tipCount: (Number(postSnap.data()?.tipCount) || 0) + tipCoins });
      }

      tx.set(senderTxRef, {
        userId: fromUserId,
        type: "spend",
        amount: -tipCoins,
        balanceAfter: senderWallet.total,
        description: `Tipped ${creator.displayName ?? "a creator"}`,
        category: "tip",
        ...coinSpendLedgerFields(senderWallet),
        tipAccountingVersion: 3,
        creatorUid: toCreatorId,
        creatorEarningKobo,
        ...(creatorEarningKobo > 0 ? { creatorLedgerEntryId: ledgerEntryId } : {}),
        serverVerified: true,
        ...(mangaId ? { relatedMangaId: mangaId } : {}),
        createdAt: now,
      });
      tx.set(creatorRef.collection("transactions").doc(), {
        userId: toCreatorId,
        type: "reward",
        amount: 0,
        balanceAfter: Number(creator.coins) || 0,
        description: creatorEarningKobo > 0
          ? `Tip from ${sender.displayName ?? "a reader"} — added to your creator earnings`
          : `Tip from ${sender.displayName ?? "a reader"}`,
        category: "tip",
        tipAccountingVersion: 3,
        coinAccountingVersion: 2,
        paidCoinsCredited: 0,
        bonusCoinsCredited: 0,
        creatorEarningKobo,
        serverVerified: true,
        ...(mangaId ? { relatedMangaId: mangaId } : {}),
        createdAt: now,
      });
      if (creatorEarningKobo > 0) {
        postEntryInTransaction(tx, db, {
          uid: toCreatorId,
          entryId: ledgerEntryId,
          type: "tip",
          amountKobo: creatorEarningKobo,
          period: periodKeyOf(new Date(now)),
          description: "Reader tip",
          refs: { coinsSent: tipCoins, ...coinBreakdownRefs(senderWallet, CREATOR_SHARE_BPS.tip), ...(mangaId ? { workId: mangaId } : {}), ...(postId ? { postId } : {}) },
          createdAt: now,
        });
      }
      return { senderDisplayName: sender.displayName as string | undefined, creatorEarningKobo };
    });

    try {
      const notice = {
        type: NotificationType.COINS_RECEIVED,
        title: "You got tipped!",
        body: postId
          ? `${result.senderDisplayName ?? "Someone"} tipped you ${tipCoins} coins on your post!`
          : `${result.senderDisplayName ?? "Someone"} tipped you ${tipCoins} coins.`,
        actionURL: result.creatorEarningKobo > 0 ? "/creator" : postId ? `/feed/${postId}` : "/profile",
        isRead: false,
        createdAt: new Date().toISOString(),
      };
      const ref = await creatorRef.collection("notifications").add(notice);
      await pushNotice(creatorRef.id, ref.id, notice);
    } catch {
      // Non-fatal.
    }

    return Response.json({ success: true, creatorEarningKobo: result.creatorEarningKobo });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN";
    const locked = message.includes("temporarily locked while a Paystack refund");
    const friendly = locked
      ? message
      : message === "INSUFFICIENT_PAID_BALANCE"
        ? "Not enough coins for this tip."
        : message === "CREATOR_NOT_FOUND"
          ? "This account isn't set up to receive tips."
          : message === "CREATOR_NOT_ELIGIBLE"
            ? "This creator can't receive tips yet. Tips open once they join creator monetisation."
          : message === "SENDER_BLOCKED"
            ? "Your account can't send tips right now."
            : "Couldn't complete the tip. Please try again.";
    if (!locked && !["INSUFFICIENT_PAID_BALANCE", "CREATOR_NOT_FOUND", "CREATOR_NOT_ELIGIBLE", "SENDER_BLOCKED"].includes(message)) {
      console.error("[tip-creator]", error);
    }
    return Response.json({ success: false, message: friendly }, { status: locked ? 423 : 400 });
  }
}

import { HOLD_MESSAGE, onCheatHold } from "@/lib/antiCheat";
import { antiCheatGate, flagForgedBody, recordSignal, signalFromToken } from "@/lib/server/antiCheat";
import { obaActiveNow } from "@/lib/oba";
import { createHash } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { NotificationType } from "@/types";
import { CREATOR_SHARE_BPS, periodKeyOf } from "@/lib/earningsConfig";
import {
  BIG_GIFT_COINS, BIG_GIFT_MIN_ACCOUNT_DAYS, GIFT_NOTE_MAX, giftById, giftLabel, gifterLevel, maxQuantity,
  type GiftStamp,
} from "@/lib/gifts";
import { adminDb } from "@/lib/server/firebaseAdmin";
import { coinWalletPatch, coinWalletControlPatch, spendPurchasedCoinWallet, coinSpendLedgerFields, mergeCoinWalletProfile } from "@/lib/server/coinWallet";
import { earnsMoney, postEntryInTransaction } from "@/lib/server/creatorLedger";
import { profileWithMonetization } from "@/lib/server/monetization";
import { coinBreakdownRefs, ngnToKobo, shareOfKobo } from "@/lib/server/ledgerMath";
import { pushNotice } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";

const ID = /^[A-Za-z0-9_-]{1,160}$/;
const DAY = 86_400_000;

class GiftError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Fields that show the sender's badges on a gift comment, read from their real profile. */
function senderBadges(sender: FirebaseFirestore.DocumentData) {
  return {
    displayName: typeof sender.displayName === "string" ? sender.displayName : "Someone",
    ...(typeof sender.photoURL === "string" ? { photoURL: sender.photoURL } : {}),
    isVerified: sender.isVerified === true,
    isPlatinum: sender.isPlatinum === true || obaActiveNow(sender),
    ...(sender.verifiedType === "creator" || sender.verifiedType === "publisher" ? { verifiedType: sender.verifiedType } : {}),
    ...(sender.isFounder === true ? { isFounder: true } : {}),
    ...(sender.isAdmin === true ? { isAdmin: true } : {}),
  };
}

/**
 * Send a gift (lib/gifts.ts) with Purchased Coins. Server-authoritative: the sender comes from the
 * verified ID token, prices come from the catalogue, and the gift comment / DM message / stats
 * are written here (clients can't write a `gift` field; firestore.rules refuses it).
 *
 * In one transaction: the sender's coins are spent, the creator's share of the coins' net value is
 * posted to their creator ledger (held 30 days like all earnings), the gift lands where it was
 * sent (a feed comment, a DM, or just the profile), and both sides' gift stats move. A retry
 * with the same `clientId` never charges twice.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const header = request.headers.get("authorization") ?? "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7) : "";
  const toUid = typeof body.toUid === "string" && ID.test(body.toUid) ? body.toUid : "";
  const gift = giftById(body.giftId);
  const quantity = typeof body.quantity === "number" && Number.isInteger(body.quantity) ? body.quantity : 1;
  const clientId = typeof body.clientId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(body.clientId) ? body.clientId : "";
  const rawNote = typeof body.note === "string" ? body.note.trim().replace(/\s+/g, " ") : "";
  const note = rawNote.slice(0, GIFT_NOTE_MAX);
  const ctx = (body.context ?? {}) as Record<string, unknown>;
  const ctxType = ctx.type;
  const postId = ctxType === "post" && typeof ctx.postId === "string" && ID.test(ctx.postId) ? ctx.postId : "";
  const conversationId = ctxType === "dm" && typeof ctx.conversationId === "string" && ID.test(ctx.conversationId) ? ctx.conversationId : "";
  const workId = ctxType === "work" && typeof ctx.workId === "string" && ID.test(ctx.workId) ? ctx.workId : "";
  // A secret admirer hides their name on the post and in the notification (not in a DM, where
  // the other person can see who's talking anyway). The ledger always records who paid.
  const anonymous = body.anonymous === true && ctxType !== "dm";

  if (!idToken || !toUid || !gift || !clientId || quantity < 1 || quantity > maxQuantity(gift)
    || !["post", "dm", "profile", "work"].includes(ctxType as string)
    || (ctxType === "post" && !postId) || (ctxType === "dm" && !conversationId) || (ctxType === "work" && !workId)) {
    // The real app only offers whole quantities within the gift's limit: anything else is forged.
    if (gift && typeof body.quantity === "number" && (!Number.isInteger(body.quantity) || body.quantity < 1 || body.quantity > maxQuantity(gift)))
      await signalFromToken(idToken, "tampered_request", { route: "gifts/send", detail: `quantity ${String(body.quantity).slice(0, 20)}` });
    return Response.json({ success: false, message: "Invalid gift." }, { status: 400 });
  }

  let db: ReturnType<typeof adminDb>;
  let fromUid: string;
  try {
    db = adminDb();
    fromUid = (await getAuth().verifyIdToken(idToken)).uid;
  } catch {
    return Response.json({ success: false, message: "Your session has expired. Please sign in again." }, { status: 401 });
  }
  if (fromUid === toUid) {
    // The app never offers gifting yourself (it would turn coins into creator earnings).
    await recordSignal(fromUid, "economy_exploit", { route: "gifts/send", detail: "gift to self" }, db);
    return Response.json({ success: false, message: "You can't send a gift to yourself." }, { status: 400 });
  }
  const gate = await antiCheatGate(fromUid, "gift", "gifts/send");
  if (gate) return gate;
  await flagForgedBody(fromUid, body, "gifts/send");

  const totalCoins = gift.coins * quantity;
  const senderRef = db.collection("users").doc(fromUid);
  const controlRef = db.collection("coinWalletControls").doc(fromUid);
  const recipientRef = db.collection("users").doc(toUid);
  const senderTxRef = senderRef.collection("transactions").doc(`gift_${clientId}`);
  const senderStatsRef = db.collection("giftStats").doc(fromUid);
  const recipientStatsRef = db.collection("giftStats").doc(toUid);
  // An anonymous supporter's doc id mustn't be their uid (ids are public), so it's a one-way hash.
  const supporterRef = recipientStatsRef.collection("supporters").doc(
    anonymous ? `anon-${createHash("sha256").update(`${fromUid}\0${toUid}`).digest("hex").slice(0, 24)}` : fromUid,
  );
  const blockedRef = recipientRef.collection("blocked").doc(fromUid);
  const postRef = postId ? db.collection("creatorFeed").doc(postId) : null;
  const convoRef = conversationId ? db.collection("conversations").doc(conversationId) : null;
  const workRef = workId ? db.collection("publishedSeries").doc(workId) : null;

  try {
    const result = await db.runTransaction(async (tx) => {
      const [already, senderSnap, controlSnap, recipientSnap, senderStatsSnap, blockedSnap, postSnap, convoSnap, workSnap] = await Promise.all([
        tx.get(senderTxRef), tx.get(senderRef), tx.get(controlRef), tx.get(recipientRef), tx.get(senderStatsRef), tx.get(blockedRef),
        postRef ? tx.get(postRef) : Promise.resolve(null),
        convoRef ? tx.get(convoRef) : Promise.resolve(null),
        workRef ? tx.get(workRef) : Promise.resolve(null),
      ]);
      if (already.exists) return { duplicate: true as const };
      if (!senderSnap.exists) throw new GiftError(403, "Your account can't send gifts right now.");
      if (!recipientSnap.exists) throw new GiftError(404, "This account no longer exists.");
      const sender = senderSnap.data()!;
      if (sender.isBanned === true || (typeof sender.suspendedUntil === "string" && Date.parse(sender.suspendedUntil) > Date.now()))
        throw new GiftError(403, "Your account can't send gifts right now.");
      if (onCheatHold(sender)) throw new GiftError(423, HOLD_MESSAGE);
      if (totalCoins >= BIG_GIFT_COINS) {
        const created = typeof sender.createdAt === "string" ? Date.parse(sender.createdAt) : NaN;
        if (!Number.isFinite(created) || Date.now() - created < BIG_GIFT_MIN_ACCOUNT_DAYS * DAY)
          throw new GiftError(403, `Gifts this big open once your account is ${BIG_GIFT_MIN_ACCOUNT_DAYS} days old.`);
      }
      if (blockedSnap.exists) throw new GiftError(403, "You can't send gifts to this account.");

      const recipient = (await profileWithMonetization(db, toUid, recipientSnap.data(), tx))!;
      if (!earnsMoney(recipient) || recipient.isBanned === true)
        throw new GiftError(403, "This creator can't receive gifts yet. Gifts open once they qualify for creator monetisation.");

      if (postRef) {
        if (!postSnap?.exists || postSnap.data()?.uid !== toUid || postSnap.data()?.isHidden === true)
          throw new GiftError(404, "This post isn't available.");
      }
      if (workRef && (!workSnap?.exists || workSnap.data()?.authorId !== toUid))
        throw new GiftError(404, "This work isn't available.");
      if (convoRef) {
        const participants = convoSnap?.exists ? (convoSnap.data()?.participants as string[] | undefined) ?? [] : [];
        if (!participants.includes(fromUid) || !participants.includes(toUid)) throw new GiftError(403, "You're not in this chat.");
      }

      const wallet = spendPurchasedCoinWallet(
        mergeCoinWalletProfile(sender, controlSnap.exists ? controlSnap.data() ?? {} : {}),
        totalCoins,
      );
      const creatorEarningKobo = shareOfKobo(ngnToKobo(wallet.netBasisSpentNGN), CREATOR_SHARE_BPS.gift);
      const now = new Date().toISOString();
      const ledgerEntryId = `gift_${fromUid.slice(0, 20)}_${clientId}`;
      const sentBefore = Number(senderStatsSnap.exists ? senderStatsSnap.data()?.sentCoins : 0) || 0;
      const level = gifterLevel(sentBefore + totalCoins);
      const stamp: GiftStamp = {
        id: gift.id, name: gift.name, emoji: gift.emoji, coins: gift.coins, quantity, tier: gift.tier,
        toUid, gifterLevel: level.level, ...(note ? { note } : {}),
      };
      const label = giftLabel(gift, quantity);
      const senderName = anonymous ? "A secret admirer" : (typeof sender.displayName === "string" ? sender.displayName : "Someone");

      tx.update(senderRef, coinWalletPatch(wallet));
      tx.set(controlRef, coinWalletControlPatch(wallet), { merge: true });
      tx.set(senderTxRef, {
        userId: fromUid, type: "spend", amount: -totalCoins, balanceAfter: wallet.total,
        description: `Sent ${label} to ${recipient.displayName ?? "a creator"}`,
        category: "gift", giftId: gift.id, quantity, ...coinSpendLedgerFields(wallet),
        creatorUid: toUid, creatorEarningKobo,
        ...(creatorEarningKobo > 0 ? { creatorLedgerEntryId: ledgerEntryId } : {}),
        context: ctxType, ...(postId ? { postId } : {}), ...(conversationId ? { conversationId } : {}), ...(workId ? { relatedMangaId: workId } : {}),
        serverVerified: true, createdAt: now,
      });
      tx.set(recipientRef.collection("transactions").doc(), {
        userId: toUid, type: "reward", amount: 0, balanceAfter: Number(recipient.coins) || 0,
        description: `${senderName} sent you ${label}${creatorEarningKobo > 0 ? ", added to your creator earnings" : ""}`,
        category: "gift", giftId: gift.id, quantity, coinAccountingVersion: 2, paidCoinsCredited: 0, bonusCoinsCredited: 0,
        creatorEarningKobo, serverVerified: true, createdAt: now,
      });
      if (creatorEarningKobo > 0) {
        postEntryInTransaction(tx, db, {
          uid: toUid, entryId: ledgerEntryId, type: "gift", amountKobo: creatorEarningKobo,
          period: periodKeyOf(new Date(now)), description: `Gift: ${label}`,
          refs: { giftId: gift.id, quantity, coinsSent: totalCoins, ...coinBreakdownRefs(wallet, CREATOR_SHARE_BPS.gift), ...(workId ? { workId } : {}), ...(postId ? { postId } : {}) },
          createdAt: now,
        });
      }

      tx.set(senderStatsRef, {
        uid: fromUid, sentCoins: FieldValue.increment(totalCoins), sentCount: FieldValue.increment(quantity),
        gifterLevel: level.level, updatedAt: now,
      }, { merge: true });
      tx.set(recipientStatsRef, {
        uid: toUid, receivedCoins: FieldValue.increment(totalCoins), receivedCount: FieldValue.increment(quantity),
        byGift: { [gift.id]: FieldValue.increment(quantity) }, lastGiftAt: now, updatedAt: now,
      }, { merge: true });
      tx.set(supporterRef, {
        uid: anonymous ? null : fromUid,
        displayName: anonymous ? "Secret admirer" : senderName,
        photoURL: anonymous ? null : (typeof sender.photoURL === "string" ? sender.photoURL : null),
        anonymous, coins: FieldValue.increment(totalCoins), gifterLevel: level.level, lastGiftId: gift.id, lastAt: now,
      }, { merge: true });

      if (postRef) {
        const commentRef = postRef.collection("comments").doc(`gift_${clientId}`);
        tx.set(commentRef, {
          ...(anonymous ? { uid: "gift-anonymous", displayName: "Secret admirer" } : { uid: fromUid, ...senderBadges(sender) }),
          text: note, gift: stamp, likes: [], parentId: null, createdAt: now,
        });
        tx.update(postRef, { commentCount: FieldValue.increment(1), giftCoins: FieldValue.increment(totalCoins) });
      }
      if (convoRef && convoSnap?.exists) {
        const convo = convoSnap.data()!;
        const others = ((convo.participants as string[]) ?? []).filter((u) => u !== fromUid);
        const unread = { ...(convo.unreadCounts ?? {}) } as Record<string, number>;
        for (const u of others) unread[u] = (unread[u] ?? 0) + 1;
        tx.set(convoRef.collection("messages").doc(`gift_${clientId}`), {
          conversationId, senderId: fromUid, text: note, gift: stamp, createdAt: now,
        });
        tx.update(convoRef, {
          lastMessage: `${gift.emoji} Sent ${label}`, lastMessageAt: now, lastSenderId: fromUid, lastMessageSeenBy: [], unreadCounts: unread,
          ...(Array.isArray(convo.hiddenFor) && convo.hiddenFor.length ? { hiddenFor: [] } : {}),
        });
      }
      return { duplicate: false as const, senderName, label, creatorEarningKobo, gifterLevel: level.level, balance: wallet.total };
    });

    if (!result.duplicate) {
      try {
        const notice = {
          type: NotificationType.COINS_RECEIVED,
          title: `${gift.emoji} You got a gift!`,
          body: `${result.senderName} sent you ${result.label}${note ? `: "${note}"` : ""}.`,
          actionURL: postId ? `/feed/${postId}` : conversationId ? `/messages?c=${conversationId}` : "/creator",
          isRead: false,
          createdAt: new Date().toISOString(),
        };
        const ref = await recipientRef.collection("notifications").add(notice);
        await pushNotice(recipientRef.id, ref.id, notice);
      } catch { /* Non-fatal. */ }
    }
    return Response.json({ success: true, duplicate: result.duplicate, ...(result.duplicate ? {} : { gifterLevel: result.gifterLevel, balance: result.balance }) });
  } catch (error) {
    if (error instanceof GiftError) return Response.json({ success: false, message: error.message }, { status: error.status });
    const message = error instanceof Error ? error.message : "UNKNOWN";
    if (message === "INSUFFICIENT_PAID_BALANCE")
      return Response.json({ success: false, insufficient: true, message: "Not enough coins for this gift." }, { status: 402 });
    if (message.includes("temporarily locked while a Paystack refund"))
      return Response.json({ success: false, message }, { status: 423 });
    console.error("[gifts/send]", error);
    return Response.json({ success: false, message: "Couldn't send the gift. Please try again." }, { status: 500 });
  }
}

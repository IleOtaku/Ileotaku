import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { coinWalletPatch, readCoinWallet, spendPurchasedCoinWallet, coinSpendLedgerFields, coinWalletControlPatch, mergeCoinWalletProfile } from "@/lib/server/coinWallet";
import { earnsMoney, postEntryInTransaction } from "@/lib/server/creatorLedger";
import { ngnToKobo, shareOfKobo } from "@/lib/server/ledgerMath";
import { CREATOR_SHARE_BPS, periodKeyOf } from "@/lib/earningsConfig";

export const dynamic = "force-dynamic";

/** Authorized, atomic creator-chapter unlock. Never accepts price or uid from the browser.
 * Firestore rules prohibit browser writes to unlocks and payout-relevant ledgers.
 *
 * The creator's cash earning (CREATOR_SHARE_BPS.chapterUnlock of the verified NGN cost basis of
 * the Purchased Coins spent) is posted to the creator ledger inside this same transaction, so an
 * unlock and its earning can never exist without each other.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const { workId, chapterId } = (await request.json().catch(() => ({}))) as {
      workId?: string; chapterId?: string;
    };
    if (typeof workId !== "string" || typeof chapterId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,160}$/.test(workId) ||
      !/^[a-zA-Z0-9_-]{1,160}$/.test(chapterId)) {
      throw new HttpError(400, "Invalid chapter.");
    }

    const db = adminDb();
    const workRef = db.collection("publishedSeries").doc(workId);
    const chapterRef = db.collection("series").doc(workId).collection("chapters").doc(chapterId);
    const userRef = db.collection("users").doc(caller.uid);
    const walletControlRef = db.collection("coinWalletControls").doc(caller.uid);

    const result = await db.runTransaction(async (tx) => {
      const [workSnap, chapterSnap, readerSnap, walletControlSnap] = await Promise.all([
        tx.get(workRef), tx.get(chapterRef), tx.get(userRef), tx.get(walletControlRef),
      ]);
      if (!workSnap.exists || workSnap.data()?.isHidden === true || !chapterSnap.exists ||
        chapterSnap.data()?.status === "draft") throw new HttpError(404, "Chapter not found.");
      if (!readerSnap.exists) throw new HttpError(403, "Account not found.");
      const work = workSnap.data()!;
      const chapter = chapterSnap.data()!;
      const reader = readerSnap.data()!;
      const walletProfile = mergeCoinWalletProfile(reader, walletControlSnap.exists ? walletControlSnap.data() ?? {} : {});
      if (work.source !== "creator" && work.source !== "african" && work.isClassic !== true) {
        throw new HttpError(400, "This chapter does not support direct coin unlock.");
      }

      const proseKey = `creator:${workId}:${chapterId}`;
      const unlockId = work.format === "prose" ? proseKey : chapterId;
      const [currentUnlock, alternateUnlock, authorSnap] = await Promise.all([
        tx.get(userRef.collection("unlocked").doc(unlockId)),
        tx.get(userRef.collection("unlocked").doc(unlockId === proseKey ? chapterId : proseKey)),
        typeof work.authorId === "string" && work.authorId.length > 0
          ? tx.get(db.collection("users").doc(work.authorId))
          : Promise.resolve(null),
      ]);
      const balance = typeof reader.coins === "number" ? reader.coins : 0;
      const purchasedBalance = readCoinWallet(reader).paid;
      if (currentUnlock.exists || alternateUnlock.exists) {
        return {
          success: true, alreadyUnlocked: true, balance,
          purchasedBalance: readCoinWallet(reader).paid,
        };
      }

      const author = authorSnap?.exists ? authorSnap.data()! : null;
      const canPrice = !!author &&
        (author.isFounder === true || author.isAdmin === true ||
          (author.isVerified === true &&
            (author.verifiedType === "creator" || author.verifiedType === "publisher")));
      const chapterNumber = chapter.chapterNumber;
      const price = work.pricingMode === "free" ? 0 :
        work.pricingMode === "fixed" ? work.fixedChapterPrice : chapter.coinPrice;
      const validPaidPrice = Number.isInteger(price) && price >= 1 && price <= 15;
      const isFree = work.isClassic === true || work.source === "public_domain" ||
        !Number.isInteger(chapterNumber) || chapterNumber <= 5 ||
        (work.pricingMode !== "fixed" && !canPrice) || work.pricingMode === "free" ||
        !validPaidPrice || work.authorId === caller.uid;

      const until = typeof reader.platinumUntil === "string"
        ? new Date(reader.platinumUntil).getTime() : 0;
      const hasPlatinum = reader.isPlatinum === true &&
        (reader.isFounder === true || reader.isAdmin === true ||
          (Number.isFinite(until) && until > Date.now()));

      if (isFree || hasPlatinum) {
        return { success: true, free: true, balance, purchasedBalance: purchasedBalance };
      }
      if (!Number.isFinite(purchasedBalance) || purchasedBalance < price) {
        throw new HttpError(402, "Not enough Purchased Coins to unlock this chapter. Phantom Coins cannot be used here.");
      }
      const walletAfter = spendPurchasedCoinWallet(walletProfile, price);
      const remaining = walletAfter.total;
      const at = new Date().toISOString();
      const creatorUid = typeof work.authorId === "string" ? work.authorId : "";
      // Only coins with a verified Paystack cost basis create cash; legacy unpriced coins and
      // self-unlocks earn nothing.
      const creatorEarningKobo = creatorUid && creatorUid !== caller.uid && earnsMoney(author)
        ? shareOfKobo(ngnToKobo(walletAfter.costBasisSpentNGN), CREATOR_SHARE_BPS.chapterUnlock)
        : 0;
      const transactionRef = userRef.collection("transactions").doc();
      const ledgerEntryId = `unlock_${transactionRef.id}`;
      tx.update(userRef, coinWalletPatch(walletAfter));
      tx.set(walletControlRef, coinWalletControlPatch(walletAfter), { merge: true });
      tx.create(userRef.collection("unlocked").doc(unlockId), {
        unlockedVia: "coins", coinsSpent: price, mangaId: workId, chapterId,
        unlockedAt: FieldValue.serverTimestamp(),
      });
      tx.create(transactionRef, {
        userId: caller.uid, type: "spend", amount: -price, balanceAfter: remaining,
        description: "Unlocked a creator chapter with coins",
        category: "chapter_unlock", relatedMangaId: workId, relatedChapterId: chapterId,
        ...coinSpendLedgerFields(walletAfter),
        ...(creatorUid ? { creatorUid } : {}),
        creatorEarningKobo,
        ...(creatorEarningKobo > 0 ? { creatorLedgerEntryId: ledgerEntryId } : {}),
        serverVerified: true, createdAt: at,
      });
      if (creatorEarningKobo > 0) {
        // The entry deliberately carries no reader identity: creators can read their own ledger.
        postEntryInTransaction(tx, db, {
          uid: creatorUid,
          entryId: ledgerEntryId,
          type: "chapter_unlock",
          amountKobo: creatorEarningKobo,
          period: periodKeyOf(new Date(at)),
          description: `Chapter unlock — ${typeof work.title === "string" ? work.title : "your series"}`,
          refs: { workId, chapterId, coinsSpent: price },
          createdAt: at,
        });
      }
      return {
        success: true, balance: remaining, paidCoins: walletAfter.paidSpent,
        purchasedBalance: walletAfter.paid,
      };
    });
    return Response.json(result);
  });
}

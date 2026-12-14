import { assertNotOnHold, guardRate } from "@/lib/server/antiCheat";
import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { coinWalletPatch, readCoinWallet, spendPurchasedCoinWallet, coinSpendLedgerFields, coinWalletControlPatch, mergeCoinWalletProfile } from "@/lib/server/coinWallet";
import { earnsMoney, postEntryInTransaction } from "@/lib/server/creatorLedger";
import { profileWithMonetization } from "@/lib/server/monetization";
import { chapterPrice, isLicensedWork } from "@/lib/chapterPricing";
import { inEarlyAccess, platinumActiveNow } from "@/lib/earlyAccess";
import { coinBreakdownRefs, ngnToKobo, shareOfKobo } from "@/lib/server/ledgerMath";
import { CREATOR_SHARE_BPS, periodKeyOf } from "@/lib/earningsConfig";
import { PLATINUM_CREDITS, creditRateKobo, creditsDocId, hasPaidPlatinumNow, isComplimentaryPlatinum, memberNetKoboInTx, memberPoolKobo, monthlyAllowance, readCredits } from "@/lib/server/platinumCredits";

export const dynamic = "force-dynamic";

/** Authorized, atomic creator-chapter unlock. Never accepts price or uid from the browser.
 * Firestore rules prohibit browser writes to unlocks and payout-relevant ledgers.
 *
 * The creator's cash earning (CREATOR_SHARE_BPS.chapterUnlock of the verified NGN cost basis of
 * the Purchased Coins spent) is posted to the creator ledger inside this same transaction, so an
 * unlock and its earning can never exist without each other.
 *
 * `method: "credits"` spends the caller's Platinum credits instead of coins (lib/server/
 * platinumCredits.ts): the creator is paid per credit from that member's own net Platinum fee.
 * Founders and admins (complimentary Platinum) read everything free.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    assertNotOnHold(caller.profile);
    await guardRate(caller.uid, "unlock", "chapters/unlock");
    const { workId, chapterId, method } = (await request.json().catch(() => ({}))) as {
      workId?: string; chapterId?: string; method?: string;
    };
    const useCredits = method === "credits";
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

    const period = periodKeyOf(new Date());
    const creditsRef = db.collection(PLATINUM_CREDITS).doc(creditsDocId(caller.uid, period));

    const result = await db.runTransaction(async (tx) => {
      const [workSnap, chapterSnap, readerSnap, walletControlSnap, creditsSnap] = await Promise.all([
        tx.get(workRef), tx.get(chapterRef), tx.get(userRef), tx.get(walletControlRef), tx.get(creditsRef),
      ]);
      if (!workSnap.exists || workSnap.data()?.isHidden === true || !chapterSnap.exists ||
        chapterSnap.data()?.status === "draft") throw new HttpError(404, "Chapter not found.");
      if (!readerSnap.exists) throw new HttpError(403, "Account not found.");
      const work = workSnap.data()!;
      const chapter = chapterSnap.data()!;
      const reader = readerSnap.data()!;
      const walletProfile = mergeCoinWalletProfile(reader, walletControlSnap.exists ? walletControlSnap.data() ?? {} : {});
      const licensed = isLicensedWork(work);
      if (work.source !== "creator" && work.source !== "african" && !licensed) {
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

      // The author's monetisation comes from the server record (lib/monetization.ts). Everything a
      // creator publishes is free until monetisation is on, whatever price is stored.
      const author = authorSnap?.exists
        ? await profileWithMonetization(db, String(work.authorId), authorSnap.data(), tx)
        : null;
      // Early-access chapters are for Platinum members until the window ends; nobody else can buy in.
      if (inEarlyAccess(chapter) && work.authorId !== caller.uid && !platinumActiveNow(reader)) {
        throw new HttpError(403, "This chapter is in Platinum early access. It opens for everyone soon.");
      }
      const price = chapterPrice(work, chapter, author);
      const isFree = price === 0 || work.authorId === caller.uid;

      // Complimentary (founder/admin) Platinum reads everything; paying members use credits.
      if (isFree || isComplimentaryPlatinum(reader)) {
        return { success: true, free: true, balance, purchasedBalance: purchasedBalance };
      }

      if (useCredits) {
        if (!hasPaidPlatinumNow(reader)) throw new HttpError(403, "Platinum credits need an active Platinum membership.");
        const credits = readCredits(creditsSnap.exists ? creditsSnap.data() : undefined, monthlyAllowance(reader));
        if (credits.used + price > credits.allowance) {
          throw new HttpError(402, `Not enough Platinum credits this month (${credits.allowance - credits.used} left). Use coins, or wait for next month's credits.`);
        }
        const creatorUid = typeof work.authorId === "string" ? work.authorId : "";
        const memberNet = await memberNetKoboInTx(tx, db, caller.uid, period);
        const earning = !licensed && creatorUid && creatorUid !== caller.uid && earnsMoney(author)
          ? Math.min(creditRateKobo(memberNet, credits.allowance) * price, Math.max(0, memberPoolKobo(memberNet) - credits.paidKobo))
          : 0;
        const at = new Date().toISOString();
        const transactionRef = userRef.collection("transactions").doc();
        const ledgerEntryId = `credit_${transactionRef.id}`;
        tx.set(creditsRef, {
          uid: caller.uid, period, allowance: credits.allowance,
          used: credits.used + price, paidKobo: credits.paidKobo + earning, updatedAt: at,
        }, { merge: true });
        tx.create(userRef.collection("unlocked").doc(unlockId), {
          unlockedVia: "platinum_credits", creditsSpent: price, mangaId: workId, chapterId,
          unlockedAt: FieldValue.serverTimestamp(),
        });
        tx.create(transactionRef, {
          userId: caller.uid, type: "spend", amount: 0, balanceAfter: balance,
          description: `Unlocked a ${licensed ? "" : "creator "}chapter with ${price} Platinum credit${price === 1 ? "" : "s"}`,
          category: "chapter_unlock", relatedMangaId: workId, relatedChapterId: chapterId,
          platinumCreditsSpent: price, period,
          ...(creatorUid ? { creatorUid } : {}),
          creatorEarningKobo: earning,
          ...(earning > 0 ? { creatorLedgerEntryId: ledgerEntryId } : {}),
          serverVerified: true, createdAt: at,
        });
        if (earning > 0) {
          postEntryInTransaction(tx, db, {
            uid: creatorUid,
            entryId: ledgerEntryId,
            type: "platinum_credit",
            amountKobo: earning,
            period,
            description: `Platinum credits — ${typeof work.title === "string" ? work.title : "your series"}`,
            refs: { workId, chapterId, credits: price, perCreditKobo: creditRateKobo(memberNet, credits.allowance), allowance: credits.allowance, shareBps: CREATOR_SHARE_BPS.platinum },
            createdAt: at,
          });
        }
        return {
          success: true, balance, purchasedBalance,
          creditsUsed: price, creditsLeft: credits.allowance - credits.used - price, creditAllowance: credits.allowance,
        };
      }
      if (!Number.isFinite(purchasedBalance) || purchasedBalance < price) {
        throw new HttpError(402, "Not enough coins to unlock this chapter.");
      }
      const walletAfter = spendPurchasedCoinWallet(walletProfile, price);
      const remaining = walletAfter.total;
      const at = new Date().toISOString();
      const creatorUid = typeof work.authorId === "string" ? work.authorId : "";
      // Only coins with a verified Paystack cost basis create cash; legacy unpriced coins and
      // self-unlocks earn nothing.
      const creatorEarningKobo = !licensed && creatorUid && creatorUid !== caller.uid && earnsMoney(author)
        ? shareOfKobo(ngnToKobo(walletAfter.netBasisSpentNGN), CREATOR_SHARE_BPS.chapterUnlock)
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
        description: licensed ? "Unlocked a chapter with coins" : "Unlocked a creator chapter with coins",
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
          refs: { workId, chapterId, coinsSpent: price, ...coinBreakdownRefs(walletAfter, CREATOR_SHARE_BPS.chapterUnlock) },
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

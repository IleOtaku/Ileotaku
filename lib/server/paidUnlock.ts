import "server-only";
import { FieldValue, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import {
  coinSpendLedgerFields, coinWalletControlPatch, coinWalletPatch, mergeCoinWalletProfile, readCoinWallet, spendPurchasedCoinWallet,
} from "./coinWallet";
import { earnsMoney, postEntryInTransaction } from "./creatorLedger";
import { coinBreakdownRefs, ngnToKobo, shareOfKobo } from "./ledgerMath";
import {
  PLATINUM_CREDITS, creditRateKobo, creditsDocId, hasPaidPlatinumNow, isComplimentaryPlatinum, memberNetKoboInTx,
  memberPoolKobo, monthlyAllowance, readCredits,
} from "./platinumCredits";
import { CREATOR_SHARE_BPS, periodKeyOf } from "@/lib/earningsConfig";
import type { PaidAccess } from "@/lib/paidMedia";

/**
 * Unlocking a paid episode or AI Shorts part (docs/paid-episodes.md). The same money rules as a
 * chapter unlock (app/api/chapters/unlock):
 *   coins   → only Purchased Coins; the creator earns CREATOR_SHARE_BPS.chapterUnlock of the
 *             verified naira those coins cost, posted to their ledger in the same transaction.
 *   credits → a paying Platinum member's monthly credits (1 credit per coin of the price); the
 *             creator is paid per credit from that member's own net Platinum fee.
 * The viewer's identity is never written to the creator's ledger.
 */

export interface PaidItem {
  kind: "episode" | "short";
  /** users/{viewer}/unlocked/{episodeUnlockId | shortUnlockId} */
  unlockId: string;
  price: number;
  creatorUid: string;
  /** The creator's profile with `monetized` from the server record (profileWithMonetization). */
  author: Record<string, unknown> | null;
  /** Earnings are shown per work: the animation series or the AI Shorts series. */
  workId: string;
  workTitle: string;
  /** Ids recorded on the unlock, the viewer's transaction and the ledger entry. */
  refs: Record<string, string | number>;
}

export interface Viewer {
  uid: string;
  profile: Record<string, unknown>;
}

/** Without a transaction: can this viewer watch it, and why. */
export function accessFor(viewer: Viewer | null, item: Pick<PaidItem, "price" | "creatorUid">, unlocked: boolean): PaidAccess {
  if (item.price <= 0) return "free";
  if (!viewer) return "locked";
  if (viewer.uid === item.creatorUid) return "owner";
  if (viewer.profile.isAdmin === true || isComplimentaryPlatinum(viewer.profile)) return "complimentary";
  return unlocked ? "unlocked" : "locked";
}

export interface UnlockResult {
  success: true;
  access: PaidAccess;
  alreadyUnlocked?: boolean;
  balance: number;
  purchasedBalance: number;
  creditsUsed?: number;
  creditsLeft?: number;
}

/** Call inside db.runTransaction after the item's own reads, before any write. */
export async function unlockInTx(
  tx: Transaction, db: Firestore, viewer: { uid: string }, item: PaidItem, method: "coins" | "credits", now = new Date(),
): Promise<UnlockResult> {
  const userRef = db.collection("users").doc(viewer.uid);
  const walletControlRef = db.collection("coinWalletControls").doc(viewer.uid);
  const period = periodKeyOf(now);
  const creditsRef = db.collection(PLATINUM_CREDITS).doc(creditsDocId(viewer.uid, period));
  const unlockRef: DocumentReference = userRef.collection("unlocked").doc(item.unlockId);
  const [readerSnap, walletSnap, creditsSnap, unlockSnap] = await Promise.all([
    tx.get(userRef), tx.get(walletControlRef), tx.get(creditsRef), tx.get(unlockRef),
  ]);
  if (!readerSnap.exists) throw new HttpError(403, "Account not found.");
  const reader = readerSnap.data()!;
  const balance = typeof reader.coins === "number" ? reader.coins : 0;
  const purchasedBalance = readCoinWallet(reader).paid;

  const access = accessFor({ uid: viewer.uid, profile: reader }, item, unlockSnap.exists);
  if (access !== "locked") {
    return { success: true, access, balance, purchasedBalance, ...(access === "unlocked" ? { alreadyUnlocked: true } : {}) };
  }

  const at = now.toISOString();
  const transactionRef = userRef.collection("transactions").doc();
  const creatorUid = item.creatorUid;
  const pays = !!creatorUid && creatorUid !== viewer.uid && earnsMoney(item.author);
  const what = item.kind === "episode" ? "an animation episode" : "an AI Shorts part";
  const title = item.workTitle || (item.kind === "episode" ? "your animation" : "your series");

  if (method === "credits") {
    if (!hasPaidPlatinumNow(reader)) throw new HttpError(403, "Platinum credits need an active Platinum membership.");
    const credits = readCredits(creditsSnap.exists ? creditsSnap.data() : undefined, monthlyAllowance(reader));
    if (credits.used + item.price > credits.allowance) {
      throw new HttpError(402, `Not enough Platinum credits this month (${credits.allowance - credits.used} left). Use coins, or wait for next month's credits.`);
    }
    const memberNet = await memberNetKoboInTx(tx, db, viewer.uid, period);
    const rate = creditRateKobo(memberNet, credits.allowance);
    const earning = pays ? Math.min(rate * item.price, Math.max(0, memberPoolKobo(memberNet) - credits.paidKobo)) : 0;
    const entryId = `credit_${transactionRef.id}`;
    tx.set(creditsRef, {
      uid: viewer.uid, period, allowance: credits.allowance,
      used: credits.used + item.price, paidKobo: credits.paidKobo + earning, updatedAt: at,
    }, { merge: true });
    tx.create(unlockRef, {
      kind: item.kind, ...item.refs, unlockedVia: "platinum_credits", creditsSpent: item.price,
      unlockedAt: FieldValue.serverTimestamp(),
    });
    tx.create(transactionRef, {
      userId: viewer.uid, type: "spend", amount: 0, balanceAfter: balance,
      description: `Unlocked ${what} with ${item.price} Platinum credit${item.price === 1 ? "" : "s"}`,
      category: "episode_unlock", ...item.refs, platinumCreditsSpent: item.price, period,
      creatorUid, creatorEarningKobo: earning, ...(earning > 0 ? { creatorLedgerEntryId: entryId } : {}),
      serverVerified: true, createdAt: at,
    });
    if (earning > 0) {
      postEntryInTransaction(tx, db, {
        uid: creatorUid, entryId, type: "platinum_credit", amountKobo: earning, period,
        description: `Platinum credits — ${title}`,
        refs: { workId: item.workId, ...item.refs, credits: item.price, perCreditKobo: rate, allowance: credits.allowance, shareBps: CREATOR_SHARE_BPS.platinum },
        createdAt: at,
      });
    }
    return {
      success: true, access: "unlocked", balance, purchasedBalance,
      creditsUsed: item.price, creditsLeft: credits.allowance - credits.used - item.price,
    };
  }

  if (!Number.isFinite(purchasedBalance) || purchasedBalance < item.price) {
    throw new HttpError(402, "Not enough coins to unlock this.");
  }
  const wallet = mergeCoinWalletProfile(reader, walletSnap.exists ? walletSnap.data() ?? {} : {});
  const after = spendPurchasedCoinWallet(wallet, item.price);
  const earning = pays ? shareOfKobo(ngnToKobo(after.netBasisSpentNGN), CREATOR_SHARE_BPS.chapterUnlock) : 0;
  const entryId = `episode_${transactionRef.id}`;
  tx.update(userRef, coinWalletPatch(after));
  tx.set(walletControlRef, coinWalletControlPatch(after), { merge: true });
  tx.create(unlockRef, {
    kind: item.kind, ...item.refs, unlockedVia: "coins", coinsSpent: item.price,
    unlockedAt: FieldValue.serverTimestamp(),
  });
  tx.create(transactionRef, {
    userId: viewer.uid, type: "spend", amount: -item.price, balanceAfter: after.total,
    description: `Unlocked ${what} with coins`,
    category: "episode_unlock", ...item.refs, ...coinSpendLedgerFields(after),
    creatorUid, creatorEarningKobo: earning, ...(earning > 0 ? { creatorLedgerEntryId: entryId } : {}),
    serverVerified: true, createdAt: at,
  });
  if (earning > 0) {
    postEntryInTransaction(tx, db, {
      uid: creatorUid, entryId, type: "episode_unlock", amountKobo: earning, period,
      description: `${item.kind === "episode" ? "Episode" : "Series part"} unlock — ${title}`,
      refs: { workId: item.workId, ...item.refs, coinsSpent: item.price, ...coinBreakdownRefs(after, CREATOR_SHARE_BPS.chapterUnlock) },
      createdAt: at,
    });
  }
  return { success: true, access: "unlocked", balance: after.total, purchasedBalance: after.paid };
}

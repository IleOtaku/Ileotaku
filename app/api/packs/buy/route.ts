import { assertNotOnHold, flagForgedBody, guardRate } from "@/lib/server/antiCheat";
import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { coinWalletPatch, readCoinWallet, spendPurchasedCoinWallet, coinSpendLedgerFields, coinWalletControlPatch, mergeCoinWalletProfile } from "@/lib/server/coinWallet";
import { earnsMoney, postEntryInTransaction } from "@/lib/server/creatorLedger";
import { profileWithMonetization } from "@/lib/server/monetization";
import { coinBreakdownRefs, ngnToKobo, shareOfKobo } from "@/lib/server/ledgerMath";
import { loadPack, PACK_ID } from "@/lib/server/packs";
import { CREATOR_SHARE_BPS, periodKeyOf } from "@/lib/earningsConfig";
import { platinumActiveNow } from "@/lib/earlyAccess";
import { packOnSale, packPrice } from "@/lib/packs";

export const dynamic = "force-dynamic";

/**
 * Buy a flair pack (lib/packs.ts) with Purchased Coins. Platinum or Oba members only. A limited
 * pack can only be bought inside its sale window; once owned it is kept for good. A creator pack
 * earns its creator CREATOR_SHARE_BPS.flairPackSale of the verified naira behind the coins, posted
 * to their ledger in the same transaction. Each sale gets an edition number ("#142").
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const body = (await request.json().catch(() => ({}))) as { packId?: unknown };
    assertNotOnHold(caller.profile);
    await guardRate(caller.uid, "buy", "packs/buy");
    await flagForgedBody(caller.uid, body, "packs/buy");
    const packId = typeof body.packId === "string" ? body.packId : "";
    if (!PACK_ID.test(packId)) throw new HttpError(400, "Invalid pack.");

    const db = adminDb();
    const userRef = db.collection("users").doc(caller.uid);
    const walletControlRef = db.collection("coinWalletControls").doc(caller.uid);
    const ownedRef = userRef.collection("packs").doc(packId);
    const statsRef = db.collection("packStats").doc(packId);

    const result = await db.runTransaction(async (tx) => {
      const [userSnap, walletControlSnap, ownedSnap, statsSnap] = await Promise.all([
        tx.get(userRef), tx.get(walletControlRef), tx.get(ownedRef), tx.get(statsRef),
      ]);
      const pack = await loadPack(db, packId, tx);
      if (!userSnap.exists) throw new HttpError(403, "Account not found.");
      const user = userSnap.data()!;
      if (user.isBanned === true) throw new HttpError(403, "Account cannot purchase items.");
      if (!pack) throw new HttpError(404, "Pack not found.");
      if (ownedSnap.exists) return { success: true, alreadyOwned: true, edition: ownedSnap.data()?.edition ?? null };
      if (pack.creatorUid && pack.creatorUid === caller.uid) throw new HttpError(400, "It's your pack: you already have it.");
      const now = Date.now();
      if (!platinumActiveNow(user, now)) throw new HttpError(403, "Packs are for Platinum and Oba members.");
      if (!packOnSale(pack, now)) {
        throw new HttpError(410, pack.official ? "This limited pack has left the store." : "This pack isn't on sale.");
      }
      const cost = packPrice(pack);
      if (!Number.isSafeInteger(cost) || cost <= 0) throw new HttpError(400, "Invalid pack price.");

      const creatorRef = pack.creatorUid ? db.collection("users").doc(pack.creatorUid) : null;
      const creatorSnap = creatorRef ? await tx.get(creatorRef) : null;
      const seller = creatorRef && creatorSnap?.exists ? await profileWithMonetization(db, creatorRef.id, creatorSnap.data(), tx) : null;

      const walletProfile = mergeCoinWalletProfile(user, walletControlSnap.exists ? walletControlSnap.data() ?? {} : {});
      if (readCoinWallet(walletProfile).paid < cost) throw new HttpError(402, "Not enough coins for this pack.");
      const walletAfter = spendPurchasedCoinWallet(walletProfile, cost);
      const nowIso = new Date(now).toISOString();
      const edition = (typeof statsSnap.data()?.sold === "number" ? statsSnap.data()!.sold : 0) + 1;
      const description = `Flair pack: ${pack.name}`;

      tx.update(userRef, coinWalletPatch(walletAfter));
      tx.set(walletControlRef, coinWalletControlPatch(walletAfter), { merge: true });
      tx.create(ownedRef, { packId, name: pack.name, official: pack.official, priceCoins: cost, edition, boughtAt: nowIso });
      tx.set(statsRef, { sold: FieldValue.increment(1), updatedAt: nowIso }, { merge: true });
      if (!pack.official) tx.update(db.collection("flairPacks").doc(packId), { sales: FieldValue.increment(1) });

      const transactionRef = userRef.collection("transactions").doc();
      const sellerUid = creatorRef && earnsMoney(seller) ? creatorRef.id : "";
      const creatorEarningKobo = sellerUid ? shareOfKobo(ngnToKobo(walletAfter.netBasisSpentNGN), CREATOR_SHARE_BPS.flairPackSale) : 0;
      tx.create(transactionRef, {
        userId: caller.uid, type: "spend", amount: -cost, balanceAfter: walletAfter.total,
        description, category: "flair_pack", packId, ...coinSpendLedgerFields(walletAfter),
        ...(sellerUid ? { creatorUid: sellerUid, creatorEarningKobo } : {}),
        ...(creatorEarningKobo > 0 ? { creatorLedgerEntryId: `flairpack_${transactionRef.id}` } : {}),
        serverVerified: true, createdAt: nowIso,
      });
      if (creatorEarningKobo > 0) {
        postEntryInTransaction(tx, db, {
          uid: sellerUid,
          entryId: `flairpack_${transactionRef.id}`,
          type: "flair_pack_sale",
          amountKobo: creatorEarningKobo,
          period: periodKeyOf(new Date(nowIso)),
          description,
          refs: { packId, coinsSpent: cost, ...coinBreakdownRefs(walletAfter, CREATOR_SHARE_BPS.flairPackSale) },
          createdAt: nowIso,
        });
      }
      return { success: true, balance: walletAfter.total, edition };
    });
    return Response.json(result);
  });
}

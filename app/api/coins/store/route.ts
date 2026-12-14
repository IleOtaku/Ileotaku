import { assertNotOnHold, guardRate } from "@/lib/server/antiCheat";
import { stickerPackPrice } from "@/lib/catalog";
import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { coinWalletPatch, readCoinWallet, spendPurchasedCoinWallet, coinSpendLedgerFields, coinWalletControlPatch, mergeCoinWalletProfile } from "@/lib/server/coinWallet";
import { earnsMoney, postEntryInTransaction } from "@/lib/server/creatorLedger";
import { profileWithMonetization } from "@/lib/server/monetization";
import { coinBreakdownRefs, ngnToKobo, shareOfKobo } from "@/lib/server/ledgerMath";
import { CREATOR_SHARE_BPS, periodKeyOf } from "@/lib/earningsConfig";
import { COVER_STYLES } from "@/lib/coverStyles";

export const dynamic = "force-dynamic";

/** Coin purchases require server-checked prices, balance and atomic ownership grants.
 * Real-money economy: every item is paid with Purchased Coins. A creator's sticker pack earns them
 * CREATOR_SHARE_BPS.stickerSale of the verified naira behind the coins, posted to their creator
 * ledger in the same transaction; official packs, cover styles and visitor reveals are platform revenue. */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    assertNotOnHold(caller.profile);
    await guardRate(caller.uid, "buy", "coins/store");
    const body = (await request.json().catch(() => ({}))) as {
      item?: "sticker_pack" | "visitor_reveal" | "cover_style"; packId?: string; styleId?: string;
    };
    if (body.item !== "sticker_pack" && body.item !== "visitor_reveal" && body.item !== "cover_style") {
      throw new HttpError(400, "Invalid purchase.");
    }
    if (body.item === "sticker_pack" &&
      (typeof body.packId !== "string" || !/^[A-Za-z0-9_-]{1,150}$/.test(body.packId))) {
      throw new HttpError(400, "Invalid sticker pack.");
    }
    const coverStyle = body.item === "cover_style"
      ? COVER_STYLES.find((style) => style.id === body.styleId && typeof style.price === "number")
      : null;
    if (body.item === "cover_style" && !coverStyle) throw new HttpError(400, "Invalid cover style.");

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
      const walletProfile = mergeCoinWalletProfile(user, walletControlSnap.exists ? walletControlSnap.data() ?? {} : {});
      if (user.isBanned === true) throw new HttpError(403, "Account cannot purchase items.");
      const now = Date.now();

      let cost: number, description: string, category: string;
      let creatorRef = null;
      if (body.item === "sticker_pack") {
        if (!packSnap?.exists || !packRef || !purchasedRef) throw new HttpError(404, "Pack not found.");
        const pack = packSnap.data()!;
        if (!(pack.isOfficial === true || pack.status === "approved")) throw new HttpError(404, "Pack unavailable.");
        if (purchasedSnap?.exists) return { success: true, alreadyOwned: true };
        // Stickers are free for now (lib/catalog.ts STICKERS_FREE): add the pack, charge nothing.
        if (stickerPackPrice(pack) === 0) {
          tx.create(purchasedRef, { addedAt: new Date(now).toISOString(), purchasedWithCoins: 0 });
          tx.update(packRef, { downloads: FieldValue.increment(1) });
          return { success: true, free: true };
        }
        cost = stickerPackPrice(pack);
        if (!Number.isSafeInteger(cost) || cost <= 0 || cost > 100000) throw new HttpError(400, "Invalid pack price.");
        if (pack.creatorUid && !pack.isOfficial && pack.creatorUid !== caller.uid) {
          creatorRef = db.collection("users").doc(pack.creatorUid);
        }
        description = "Sticker pack: " + (typeof pack.name === "string" ? pack.name : packRef.id);
        category = "sticker_pack";
      } else if (body.item === "visitor_reveal") {
        const until = typeof visitorSnap?.data()?.expiresAt === "string"
          ? new Date(visitorSnap.data()!.expiresAt).getTime() : 0;
        if (Number.isFinite(until) && until > now) return { success: true, alreadyOwned: true };
        cost = 10;
        description = "Reveal profile visitors for 24 hours";
        category = "profile_visitor_reveal";
      } else {
        if (!coverStyle || typeof coverStyle.price !== "number") throw new HttpError(400, "Invalid cover style.");
        const owned = Array.isArray(user.ownedCoverStyles) ? user.ownedCoverStyles : [];
        if (owned.includes(coverStyle.id)) {
          tx.update(userRef, { coverStyle: coverStyle.id, coverPhotoURL: null });
          return { success: true, alreadyOwned: true };
        }
        cost = coverStyle.price;
        description = "Profile cover style: " + coverStyle.label;
        category = "profile_cover_style";
      }
      const creatorSnap = creatorRef ? await tx.get(creatorRef) : null;
      const seller = creatorRef && creatorSnap?.exists ? await profileWithMonetization(db, creatorRef.id, creatorSnap.data(), tx) : null;
      const available = readCoinWallet(walletProfile).paid;
      if (available < cost) throw new HttpError(402, "Not enough coins for this purchase.");
      const walletAfter = spendPurchasedCoinWallet(walletProfile, cost);
      const nextBalance = walletAfter.total;
      const nowIso = new Date(now).toISOString();
      tx.update(userRef, {
        ...coinWalletPatch(walletAfter),
        ...(coverStyle ? {
          ownedCoverStyles: FieldValue.arrayUnion(coverStyle.id),
          coverStyle: coverStyle.id,
          coverPhotoURL: null,
        } : {}),
      });
      tx.set(walletControlRef, coinWalletControlPatch(walletAfter), { merge: true });
      if (body.item === "sticker_pack" && purchasedRef && packRef) {
        tx.create(purchasedRef, { addedAt: nowIso, purchasedWithCoins: cost });
        tx.update(packRef, { downloads: FieldValue.increment(1) });
      } else if (body.item === "visitor_reveal") {
        tx.set(visitorRef, {
          revealedAt: nowIso,
          expiresAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
        });
      }
      const transactionRef = userRef.collection("transactions").doc();
      const sellerUid = creatorRef && earnsMoney(seller) ? creatorRef.id : "";
      const creatorEarningKobo = sellerUid ? shareOfKobo(ngnToKobo(walletAfter.netBasisSpentNGN), CREATOR_SHARE_BPS.stickerSale) : 0;
      tx.create(transactionRef, {
        userId: caller.uid, type: "spend", amount: -cost, balanceAfter: nextBalance,
        description, category, ...coinSpendLedgerFields(walletAfter),
        ...(sellerUid ? { creatorUid: sellerUid, creatorEarningKobo } : {}),
        ...(creatorEarningKobo > 0 ? { creatorLedgerEntryId: `sticker_${transactionRef.id}` } : {}),
        serverVerified: true, createdAt: nowIso,
      });
      if (creatorEarningKobo > 0) {
        postEntryInTransaction(tx, db, {
          uid: sellerUid,
          entryId: `sticker_${transactionRef.id}`,
          type: "sticker_sale",
          amountKobo: creatorEarningKobo,
          period: periodKeyOf(new Date(nowIso)),
          description,
          refs: { packId: packRef?.id ?? null, coinsSpent: cost, ...coinBreakdownRefs(walletAfter, CREATOR_SHARE_BPS.stickerSale) },
          createdAt: nowIso,
        });
      }
      return { success: true, balance: nextBalance };
    });
    return Response.json(result);
  });
}

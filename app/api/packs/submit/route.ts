import { assertNotOnHold, guardRate } from "@/lib/server/antiCheat";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { earnsMoney } from "@/lib/server/creatorLedger";
import { profileWithMonetization } from "@/lib/server/monetization";
import { CREATOR_PACK_PRICE_COINS, MAX_PENDING_PACKS, validCreatorPackDraft } from "@/lib/packs";

export const dynamic = "force-dynamic";

/**
 * A monetised creator submits a flair pack they built (app/packs/create). It waits for an admin
 * (app/api/admin/packs) before it goes on sale. The price is always the standard creator-pack
 * price: creators can't set it, only an admin can raise it later.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const body = await request.json().catch(() => ({}));
    assertNotOnHold(caller.profile);
    await guardRate(caller.uid, "submit", "packs/submit");
    const checked = validCreatorPackDraft(body);
    if (!checked.ok) throw new HttpError(400, checked.message);
    const profile = caller.profile;
    if (profile.isBanned === true) throw new HttpError(403, "Your account can't sell packs.");

    const db = adminDb();
    const seller = await profileWithMonetization(db, caller.uid, profile);
    if (!earnsMoney(seller)) throw new HttpError(403, "Selling packs is for monetised creators. Keep posting: you'll get there.");
    const pending = await db.collection("flairPacks").where("creatorUid", "==", caller.uid).where("status", "==", "pending").limit(MAX_PENDING_PACKS).get();
    if (pending.size >= MAX_PENDING_PACKS) throw new HttpError(429, `You have ${MAX_PENDING_PACKS} packs waiting for review already.`);

    const ref = db.collection("flairPacks").doc();
    const createdAt = new Date().toISOString();
    await ref.set({
      ...checked.draft,
      creatorUid: caller.uid,
      creatorName: typeof profile.displayName === "string" ? profile.displayName : "Creator",
      status: "pending",
      priceCoins: CREATOR_PACK_PRICE_COINS,
      sales: 0,
      createdAt,
      updatedAt: createdAt,
    });
    return Response.json({ success: true, packId: ref.id });
  });
}

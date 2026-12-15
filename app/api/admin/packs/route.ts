import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { PACK_ID } from "@/lib/server/packs";
import { NotificationType } from "@/types";
import { validAdminPrice } from "@/lib/packs";
import { NoticeOutbox } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";

/**
 * Admins review creator flair packs.
 *   approve  → on sale at the standard price; the creator gets their own pack free
 *   reject   → with a reason the creator sees
 *   delist   → off the store; everyone who bought it keeps it
 *   relist   → back on sale
 *   price    → raise one pack's price (never below the standard creator-pack price). Creators can't.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Admins only.");
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; packId?: unknown; priceCoins?: unknown; reason?: unknown };
    const packId = typeof body.packId === "string" && PACK_ID.test(body.packId) ? body.packId : "";
    if (!packId) throw new HttpError(400, "Invalid pack.");
    const action = body.action;
    if (action !== "approve" && action !== "reject" && action !== "delist" && action !== "relist" && action !== "price") {
      throw new HttpError(400, "Unknown action.");
    }

    const db = adminDb();
    const ref = db.collection("flairPacks").doc(packId);
    const now = new Date().toISOString();
    const notices = new NoticeOutbox();
    const out = await db.runTransaction(async (tx) => {
      notices.reset();
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpError(404, "Pack not found.");
      const pack = snap.data()!;
      const creatorUid = String(pack.creatorUid ?? "");
      const notify = (title: string, text: string) => {
        if (!creatorUid) return;
        notices.write(tx, db.collection("users").doc(creatorUid), {
          type: NotificationType.ANNOUNCEMENT, title, body: text, actionURL: "/packs/create",
          sentByName: "ÍléOtaku", isRead: false, createdAt: now,
        }, `pack_${packId}_${action}_${Date.now()}`);
      };
      if (action === "approve") {
        if (pack.status !== "pending" && pack.status !== "rejected") throw new HttpError(409, "Only a waiting pack can be approved.");
        tx.update(ref, { status: "approved", approvedAt: now, approvedBy: caller.uid, rejectionReason: null, updatedAt: now });
        if (creatorUid) {
          tx.set(db.collection("users").doc(creatorUid).collection("packs").doc(packId), {
            packId, name: pack.name, official: false, priceCoins: 0, edition: 0, boughtAt: now, creatorCopy: true,
          }, { merge: true });
        }
        notify("Your pack is live 🎉", `"${pack.name}" passed review and is on sale now. It's in your packs to wear, too.`);
        return { status: "approved" };
      }
      if (action === "reject") {
        const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
        if (!reason) throw new HttpError(400, "Tell the creator why.");
        if (pack.status !== "pending") throw new HttpError(409, "Only a waiting pack can be rejected.");
        tx.update(ref, { status: "rejected", rejectionReason: reason, reviewedBy: caller.uid, updatedAt: now });
        notify("Your pack needs changes", `"${pack.name}": ${reason}`);
        return { status: "rejected" };
      }
      if (action === "delist" || action === "relist") {
        if (action === "delist" && pack.status !== "approved") throw new HttpError(409, "Only a pack on sale can be delisted.");
        if (action === "relist" && pack.status !== "delisted") throw new HttpError(409, "Only a delisted pack can be relisted.");
        const status = action === "delist" ? "delisted" : "approved";
        tx.update(ref, { status, updatedAt: now, reviewedBy: caller.uid });
        return { status };
      }
      const price = validAdminPrice(body.priceCoins);
      if (price === null) throw new HttpError(400, "Prices start at the standard pack price and go up in whole coins.");
      tx.update(ref, { priceCoins: price, priceSetBy: caller.uid, updatedAt: now });
      return { priceCoins: price };
    });
    await notices.flush();
    return Response.json({ success: true, ...out });
  });
}

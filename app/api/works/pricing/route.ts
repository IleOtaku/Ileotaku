import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { canPriceChapters, isLicensedWork, licensedPricingProblem } from "@/lib/chapterPricing";
import { profileWithMonetization } from "@/lib/server/monetization";
export const dynamic = "force-dynamic";
type Policy = "creator" | "free" | "fixed";
const validId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(v);
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const body = (await request.json().catch(() => ({}))) as { workId?: unknown; mode?: unknown; price?: unknown; locked?: unknown };
    if (!validId(body.workId) || !["creator", "free", "fixed"].includes(String(body.mode)))
      throw new HttpError(400, "Invalid series or pricing mode.");
    const mode = body.mode as Policy;
    if (mode === "fixed" && (!Number.isInteger(body.price) || (body.price as number) < 0 || (body.price as number) > 15))
      throw new HttpError(400, "Fixed price must be 0-15 coins.");
    const db = adminDb();
    const ref = db.collection("publishedSeries").doc(body.workId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new HttpError(404, "Series not found.");
    const work = snapshot.data()!;
    const adminType = caller.profile.adminType;
    const isEditorAdmin = caller.profile.isAdmin === true && (caller.isSuperAdmin || adminType === "sub");
    const isOwner = work.authorId === caller.uid;
    if (!isEditorAdmin && !isOwner) throw new HttpError(403, "Not permitted to set prices.");
    if (work.pricingLockedByAdmin === true && !isEditorAdmin)
      throw new HttpError(403, "An administrator has locked pricing for this series.");
    // Licensed/public-domain works have no creator on Ileotaku: admins price them, the platform
    // keeps what readers pay, and only a fixed price (or free) applies. NonCommercial licences can't be sold.
    const licensed = isLicensedWork(work);
    if (licensed) {
      if (!isEditorAdmin) throw new HttpError(403, "Only administrators can price licensed and public-domain series.");
      if (mode === "creator") throw new HttpError(400, "Licensed series use a fixed price or free.");
      if (mode === "fixed" && (body.price as number) > 0) {
        const problem = licensedPricingProblem(work);
        if (problem) throw new HttpError(400, problem);
      }
    }
    if (body.locked !== undefined && !isEditorAdmin)
      throw new HttpError(403, "Only administrators can change the pricing lock.");
    // A creator can always make their book free, but charging needs monetisation (lib/monetization.ts).
    if (!isEditorAdmin && mode === "fixed" && (body.price as number) > 0) {
      const me = await profileWithMonetization(db, caller.uid, caller.profile);
      if (!canPriceChapters(me)) throw new HttpError(403, "Turn on creator monetisation before charging for chapters.");
    }
    const now = new Date().toISOString();
    const patch = {
      pricingMode: mode,
      fixedChapterPrice: mode === "fixed" ? body.price : 0,
      ...(isEditorAdmin ? { pricingLockedByAdmin: body.locked === true } : {}),
      pricingUpdatedAt: now,
      pricingUpdatedBy: caller.uid,
    };
    await ref.update(patch);
    await db.collection("pricingAudit").add({ workId: body.workId, actorUid: caller.uid, mode, price: patch.fixedChapterPrice, admin: isEditorAdmin, ...(licensed ? { licensed: true } : {}), timestamp: now });
    return Response.json({ success: true, ...patch });
  });
}

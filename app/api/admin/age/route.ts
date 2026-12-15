import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { ADULT_AGE, ageOn, birthDateProblem, formatBirthDate, parseBirthDate } from "@/lib/agePolicy";
import { destroyIdPhoto, profileAgeFields, signedIdUrl } from "@/lib/server/ageRecords";
import { NotificationType } from "@/types";
import { NoticeOutbox } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Admin side of age protection (lib/agePolicy.ts). Every action is written to ageAudit.
 *   view          → a 5-minute link to the ID photo waiting for review (the viewing is audited)
 *   approve       → adult verified; the photo is deleted
 *   reject        → with a reason the person sees; the photo is deleted; they can retry in 24h
 *   setBirthDate  → correct someone's recorded date of birth (a reason is required). Making them
 *                   under 18 removes adult verification; under 13 blocks the account.
 * An admin can't act on their own account.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Admins only.");
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; uid?: unknown; note?: unknown; birthDate?: unknown };
    const uid = typeof body.uid === "string" && ID.test(body.uid) ? body.uid : "";
    if (!uid) throw new HttpError(400, "Pick an account.");
    if (uid === caller.uid) throw new HttpError(403, "Another admin has to do this for your own account.");
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
    const db = adminDb();
    const now = new Date();
    const at = now.toISOString();
    const adminName = typeof caller.profile.displayName === "string" ? caller.profile.displayName : "Admin";
    const recordRef = db.collection("ageRecords").doc(uid);
    const userRef = db.collection("users").doc(uid);
    const audit = (action: string, extra: Record<string, unknown> = {}) => ({
      uid, action, by: caller.uid, byName: adminName, at, note, ...extra,
    });

    if (body.action === "view") {
      const record = await recordRef.get();
      const v = record.data()?.verification as { status?: string; publicId?: string; format?: string } | undefined;
      if (!record.exists || v?.status !== "pending" || !v.publicId || !v.format) throw new HttpError(404, "No ID waiting for review.");
      await db.collection("ageAudit").add(audit("view"));
      return Response.json({ success: true, url: signedIdUrl(v.publicId, v.format), birthDate: record.data()?.birthDate ?? null },
        { headers: { "Cache-Control": "private, no-store" } });
    }

    if (body.action === "approve" || body.action === "reject") {
      const approve = body.action === "approve";
      if (!approve && !note) throw new HttpError(400, "Tell them why, so they can fix it.");
      const notices = new NoticeOutbox();
      const publicId = await db.runTransaction(async (tx) => {
        notices.reset();
        const [record, user] = await Promise.all([tx.get(recordRef), tx.get(userRef)]);
        const v = record.data()?.verification as { status?: string; publicId?: string } | undefined;
        if (!record.exists || v?.status !== "pending") throw new HttpError(409, "This request was already decided.");
        const birth = parseBirthDate(record.data()?.birthDate);
        if (approve && (!birth || ageOn(birth, now) < ADULT_AGE))
          throw new HttpError(409, "Their recorded date of birth says they're under 18. Correct it first if the ID shows otherwise.");
        if (!user.exists) throw new HttpError(404, "Account not found.");
        tx.update(recordRef, {
          verification: { status: approve ? "approved" : "rejected", decidedBy: caller.uid, decidedByName: adminName, decidedAt: at, note, publicId: v.publicId ?? null, photoDeleted: false },
        });
        tx.update(userRef, approve
          ? { adultVerifiedAt: at, adultVerification: FieldValue.delete() }
          : { adultVerification: { status: "rejected", submittedAt: at, reason: note } });
        notices.write(tx, userRef, {
          type: NotificationType.AGE_VERIFICATION,
          title: approve ? "You're verified as 18+" : "We couldn't verify your age",
          body: approve
            ? "Your ID photo has been deleted. You can now turn on explicit content in Settings."
            : `Your ID photo has been deleted. ${note} You can try again in 24 hours.`,
          actionURL: "/profile?tab=settings", sentByName: "ÍléOtaku Safety", isRead: false, createdAt: at,
        }, `age_${at.replace(/[^0-9]/g, "")}`);
        tx.set(db.collection("ageAudit").doc(), audit(approve ? "approve" : "reject"));
        return v.publicId ?? "";
      });
      await notices.flush();
      const deleted = publicId ? await destroyIdPhoto(publicId) : true;
      if (deleted) await recordRef.set({ verification: { photoDeleted: true, publicId: null } }, { merge: true });
      return Response.json({ success: true, photoDeleted: deleted });
    }

    if (body.action === "setBirthDate") {
      if (!note) throw new HttpError(400, "Give a reason for the change (kept on record).");
      const birth = parseBirthDate(body.birthDate);
      const problem = birthDateProblem(birth, now);
      if (!birth || problem) throw new HttpError(400, "Enter a real date of birth.");
      const fields = profileAgeFields(birth, now, at);
      const adult = ageOn(birth, now) >= ADULT_AGE;
      await db.runTransaction(async (tx) => {
        const [record, user] = await Promise.all([tx.get(recordRef), tx.get(userRef)]);
        if (!user.exists) throw new HttpError(404, "Account not found.");
        const previous = record.data()?.birthDate ?? null;
        const entry = { birthDate: formatBirthDate(birth), at, by: caller.uid, reason: note };
        tx.set(recordRef, {
          uid, birthDate: formatBirthDate(birth), setAt: at, setBy: caller.uid, source: "admin",
          history: [...((record.data()?.history as unknown[]) ?? []), entry].slice(-20),
        }, { merge: true });
        tx.update(userRef, {
          ...fields,
          // Someone shown to be under 18 loses adult access at once.
          ...(adult ? {} : { adultVerifiedAt: FieldValue.delete(), showExplicit: false }),
        });
        tx.set(db.collection("ageAudit").doc(), audit("setBirthDate", { from: previous, to: formatBirthDate(birth) }));
      });
      return Response.json({ success: true, ageBlocked: fields.ageBlocked, adult });
    }

    throw new HttpError(400, "Unknown action.");
  });
}

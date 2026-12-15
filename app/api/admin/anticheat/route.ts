import { FieldValue } from "firebase-admin/firestore";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { recordSignal } from "@/lib/server/antiCheat";
import { NotificationType } from "@/types";
import { NoticeOutbox } from "@/lib/server/noticePush";

export const dynamic = "force-dynamic";

const ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Admins review anti-cheat cases (lib/antiCheat.ts).
 *   ban    → permanent ban; the case closes as "banned"
 *   clear  → a false positive: the hold and its suspension lift, the score resets, and the person
 *            is told sorry and that they can carry on
 *   flag   → an admin opens a case on someone themselves (holds them, like a critical signal)
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Admins only.");
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; caseId?: unknown; uid?: unknown; note?: unknown };
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
    const db = adminDb();
    const now = new Date().toISOString();
    const adminName = typeof caller.profile.displayName === "string" ? caller.profile.displayName : "Admin";

    if (body.action === "flag") {
      const uid = typeof body.uid === "string" && ID.test(body.uid) ? body.uid : "";
      if (!uid) throw new HttpError(400, "Pick an account.");
      if (uid === caller.uid) throw new HttpError(400, "You can't flag yourself.");
      if (!note) throw new HttpError(400, "Say why you're flagging this account.");
      const decision = await recordSignal(uid, "admin_flag", { route: "admin", detail: `${adminName}: ${note}` }, db);
      if (decision === "error") throw new HttpError(500, "Couldn't open the case. Try again.");
      return Response.json({ success: true, decision });
    }

    if (body.action !== "ban" && body.action !== "clear") throw new HttpError(400, "Unknown action.");
    const caseId = typeof body.caseId === "string" && ID.test(body.caseId) ? body.caseId : "";
    if (!caseId) throw new HttpError(400, "Invalid case.");
    const caseRef = db.collection("cheatCases").doc(caseId);

    const notices = new NoticeOutbox();
    const result = await db.runTransaction(async (tx) => {
      notices.reset();
      const caseSnap = await tx.get(caseRef);
      if (!caseSnap.exists) throw new HttpError(404, "Case not found.");
      const c = caseSnap.data()!;
      if (c.status !== "open") throw new HttpError(409, "This case is already closed.");
      const uid = String(c.uid ?? "");
      if (!uid) throw new HttpError(400, "Case has no account.");
      if (uid === caller.uid) throw new HttpError(403, "Another admin has to review a case about you.");
      const userRef = db.collection("users").doc(uid);
      const scoreRef = db.collection("cheatScores").doc(uid);
      const userSnap = await tx.get(userRef);
      const user = userSnap.data() ?? {};
      const hold = (user.antiCheatHold ?? null) as { caseId?: string; prevSuspendedUntil?: string } | null;
      const holdIsThisCase = hold?.caseId === caseId;
      const close = { status: body.action === "ban" ? "banned" : "cleared", resolvedBy: caller.uid, resolvedByName: adminName, resolvedAt: now, resolutionNote: note, updatedAt: now };

      if (body.action === "ban") {
        if (c.staff === true && caller.profile.isFounder !== true && caller.profile.adminType)
          throw new HttpError(403, "Only a super admin can ban a staff account.");
        tx.set(userRef, {
          isBanned: true, bannedAt: now, bannedReason: `Anti-cheat: ${note || String(c.trigger ?? "exploiting")}`,
          ...(holdIsThisCase ? { antiCheatHold: FieldValue.delete() } : {}),
        }, { merge: true });
        tx.set(db.collection("bannedEmails").doc(uid), {
          uid, email: typeof user.email === "string" ? user.email : "", bannedBy: caller.uid, bannedAt: now,
          reason: `Anti-cheat case ${caseId}${note ? `: ${note}` : ""}`,
        });
      } else {
        // A mistake: lift everything the hold did, put back any earlier suspension, forget the score.
        if (holdIsThisCase) {
          const prev = hold?.prevSuspendedUntil && Date.parse(hold.prevSuspendedUntil) > Date.now() ? hold.prevSuspendedUntil : null;
          tx.set(userRef, {
            antiCheatHold: FieldValue.delete(),
            antiCheatWarnedAt: FieldValue.delete(),
            suspendedUntil: prev ?? FieldValue.delete(),
          }, { merge: true });
        }
        tx.set(scoreRef, { events: [], score: 0, warnedAt: FieldValue.delete(), staffCaseId: FieldValue.delete(), clearedAt: now, updatedAt: now }, { merge: true });
        notices.write(tx, userRef, {
          type: NotificationType.RESTRICTION_LIFTED,
          title: "You're all clear",
          body: "Sorry about that: our team checked the activity that put your account on hold and it was a mistake. Everything's back to normal, carry on.",
          actionURL: "/", sentByName: "ÍléOtaku Safety", isRead: false, createdAt: now,
        }, `cheat_clear_${caseId}`);
      }
      tx.set(caseRef, close, { merge: true });
      return { uid, status: close.status };
    });
    await notices.flush();

    // Tidy the "needs review" notices the admins got for this case.
    const admins = await db.collection("users").where("isAdmin", "==", true).limit(50).get();
    await Promise.all(admins.docs.map((d) => d.ref.collection("notifications").doc(`cheat_${caseId}`).update({ isRead: true }).catch(() => {})));
    return Response.json({ success: true, ...result });
  });
}

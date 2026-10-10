import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { idIsSafe } from "@/lib/animationCatalog";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const payload = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (!idIsSafe(payload.seriesId)) throw new HttpError(400, "Invalid animation.");
    const reason = typeof payload.reason === "string" ? payload.reason.trim().slice(0, 2500) : "";
    if (reason.length < 15) throw new HttpError(400, "Explain which rights have been infringed.");
    const db = adminDb();
    const doc = await db.collection("animationSeries").doc(payload.seriesId).get();
    if (!doc.exists) throw new HttpError(404, "Series not found.");
    const ep = payload.episodeId === "" ? "" : payload.episodeId;
    if (ep && !idIsSafe(ep)) throw new HttpError(400, "Invalid episode.");
    const id = [caller.uid, payload.seriesId, ep || "series"].join("_");
    await db.collection("animationReports").doc(id).set({
      reporterUid: caller.uid, seriesId: payload.seriesId, episodeId: ep || "",
      reason, status: "pending", reportedAt: new Date().toISOString(),
    }, { merge: true });
    return Response.json({ success: true });
  });
}
export async function GET(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Admins only.");
    const snap = await adminDb().collection("animationReports").where("status", "==", "pending").limit(100).get();
    return Response.json({ reports: snap.docs.map(d=>({ ...d.data(), id:d.id })) },
      { headers: { "Cache-Control": "private, no-store" } });
  });
}

export async function PATCH(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.isAdmin !== true) throw new HttpError(403, "Admins only.");
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const id = body.id;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,420}$/.test(id) ||
        !["resolved", "dismissed"].includes(String(body.status)))
      throw new HttpError(400, "Invalid report resolution.");
    const db = adminDb();
    const ref = db.collection("animationReports").doc(id);
    const audit = db.collection("animationModerationAudit").doc();
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data()?.status !== "pending")
        throw new HttpError(404, "Pending report not found.");
      const when = new Date().toISOString();
      tx.update(ref, { status: body.status, reviewNote: String(body.note || "").slice(0, 600),
        reviewedAt: when, reviewedBy: caller.uid });
      tx.create(audit, { action: "report_" + body.status, reportId: id,
        moderatorUid: caller.uid, createdAt: when });
    });
    return Response.json({ success: true });
  });
}

import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { idIsSafe, validateEvidenceUrl, verifyRightsInput } from "@/lib/animationCatalog";

export const dynamic = "force-dynamic";
const db = () => adminDb();
const textField = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";

export async function GET(request: Request) {
  return handle(async () => {
    const u = new URL(request.url);
    const mine = u.searchParams.get("mine") === "1";
    if (mine) {
      const caller = await authenticate(request);
      const snap = await db().collection("animationSeries").where("authorId", "==", caller.uid).limit(100).get();
      return Response.json({ series: snap.docs.map(d => ({ ...d.data(), id: d.id })) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const id = u.searchParams.get("id");
    if (id && !idIsSafe(id)) throw new HttpError(400, "Invalid animation ID.");
    if (id) {
      const doc = await db().collection("animationSeries").doc(id).get();
      if (!doc.exists || doc.data()?.status !== "approved")
        throw new HttpError(404, "Animation not found.");
      return Response.json({ series: { ...doc.data(), id: doc.id } }, { headers: { "Cache-Control": "no-store" } });
    }
    const snap = await db().collection("animationSeries").where("status", "==", "approved").limit(100).get();
    return Response.json({ series: snap.docs.map(d => ({ ...d.data(), id: d.id })) }, { headers: { "Cache-Control": "no-store" } });
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.creatorAccessRevoked === true) throw new HttpError(403, "Creator access was removed. Contact support to appeal.");
    const p = caller.profile;
    if (p.isBanned === true || (p.isCreator !== true && p.isPublisher !== true && p.isAdmin !== true))
      throw new HttpError(403, "Activate a creator account before submitting animations.");
    const data = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (!verifyRightsInput(data.rightsBasis) || data.rightsAccepted !== true)
      throw new HttpError(400, "Confirm that you own all video, audio and distribution rights.");
    if (!validateEvidenceUrl(data.rightsEvidenceUrl))
      throw new HttpError(400, "Provide an HTTPS rights evidence URL (portfolio, license, or written permission).");
    const title = textField(data.title, 150);
    const synopsis = textField(data.synopsis, 3000);
    if (title.length < 3 || synopsis.length < 20)
      throw new HttpError(400, "A title and meaningful synopsis are required.");
    const now = new Date().toISOString();
    const ref = db().collection("animationSeries").doc();
    await ref.create({
      title, synopsis, authorId: caller.uid, creatorName: textField(p.displayName, 90) || "Independent creator",
      posterUrl: "", status: "pending", source: "creator", rightsBasis: data.rightsBasis,
      rightsEvidenceUrl: data.rightsEvidenceUrl, license: textField(data.license, 120),
      licenseUrl: validateEvidenceUrl(data.licenseUrl) ? data.licenseUrl : "",
      attribution: textField(data.attribution, 400),
      createdAt: now, updatedAt: now, reviewNote: "",
    });
    return Response.json({ success: true, id: ref.id, status: "pending" }, { status: 201 });
  });
}

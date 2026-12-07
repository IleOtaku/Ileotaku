import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import {
  CONTENT_RATINGS, cleanGenres, idIsSafe, validateArtworkUrl, validateEvidenceUrl, verifyRightsInput,
  type ContentRating,
} from "@/lib/animationCatalog";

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
    const snap = await db().collection("animationSeries").where("status", "==", "approved").limit(200).get();
    const series = await Promise.all(snap.docs.map(async (d) => {
      const data = d.data();
      // Approvals clear episodeCount; recount once here and keep it on the series so the browse
      // page never has to open every series.
      if (typeof data.episodeCount !== "number") {
        try {
          const counted = await d.ref.collection("episodes").where("status", "==", "approved").count().get();
          const episodeCount = counted.data().count;
          void d.ref.update({ episodeCount }).catch(() => {});
          return { ...data, id: d.id, episodeCount };
        } catch { /* fall through with no count */ }
      }
      return { ...data, id: d.id };
    }));
    return Response.json({ series }, { headers: { "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300" } });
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
      genres: cleanGenres(data.genres),
      contentRating: CONTENT_RATINGS.includes(data.contentRating as ContentRating) ? data.contentRating : "all",
      audioLanguage: textField(data.audioLanguage, 40),
      bannerUrl: "", episodeCount: 0, plays: 0,
      createdAt: now, updatedAt: now, reviewNote: "",
    });
    return Response.json({ success: true, id: ref.id, status: "pending" }, { status: 201 });
  });
}

/** The creator (or an admin) dresses an existing series: artwork, genres, rating, audio language.
 * Rights fields, title and status never change here. */
export async function PATCH(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    const data = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (!idIsSafe(data.id)) throw new HttpError(400, "Invalid animation ID.");
    const ref = db().collection("animationSeries").doc(data.id);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, "Animation not found.");
    if (snap.data()?.authorId !== caller.uid && caller.profile.isAdmin !== true) throw new HttpError(403, "Only the creator can edit this series.");
    if (snap.data()?.status === "removed") throw new HttpError(403, "Series is disabled.");
    const patch: Record<string, unknown> = {};
    for (const key of ["posterUrl", "bannerUrl"] as const) {
      if (!(key in data)) continue;
      if (data[key] === "") patch[key] = "";
      else if (validateArtworkUrl(data[key])) patch[key] = data[key];
      else throw new HttpError(400, "Upload artwork with the studio uploader.");
    }
    if ("genres" in data) patch.genres = cleanGenres(data.genres);
    if ("contentRating" in data) {
      if (!CONTENT_RATINGS.includes(data.contentRating as ContentRating)) throw new HttpError(400, "Choose an age rating.");
      patch.contentRating = data.contentRating;
    }
    if ("audioLanguage" in data) patch.audioLanguage = textField(data.audioLanguage, 40);
    if (!Object.keys(patch).length) throw new HttpError(400, "Nothing to update.");
    patch.updatedAt = new Date().toISOString();
    await ref.update(patch);
    return Response.json({ success: true });
  });
}

import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import {
  allows, animationMaturity, authorMayRate, isMaturity, legacyAnimationRating, maturityRank, viewerMaturity,
  MATURITY_LABEL, type Maturity,
} from "@/lib/contentRatings";
import {
  CONTENT_RATINGS, cleanGenres, idIsSafe, validateArtworkUrl, validateEvidenceUrl, verifyRightsInput,
  type ContentRating,
} from "@/lib/animationCatalog";

export const dynamic = "force-dynamic";
const db = () => adminDb();
const textField = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";

/** The viewer's age level, from their token when they send one. Signed out: general. */
async function viewerLevel(request: Request): Promise<Maturity> {
  if (!request.headers.get("authorization")) return "general";
  return viewerMaturity((await authenticate(request)).profile);
}

/** A rating from the studio: the new three-level scale, or the old 4-step one. */
function ratingFrom(data: Record<string, unknown>): Maturity | null {
  if (isMaturity(data.maturity)) return data.maturity;
  if ("contentRating" in data) {
    if (!CONTENT_RATINGS.includes(data.contentRating as ContentRating)) return null;
    return animationMaturity({ contentRating: data.contentRating });
  }
  return null;
}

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
      // Explicit series aren't even listed for viewers who can't watch them.
      const level = animationMaturity(doc.data());
      if (level === "explicit" && !allows(await viewerLevel(request), level))
        throw new HttpError(403, `This series is rated ${MATURITY_LABEL[level]}.`);
      return Response.json({ series: { ...doc.data(), id: doc.id } }, { headers: { "Cache-Control": "private, no-store" } });
    }
    // The public, cached list never includes explicit series; an ID-checked adult who turned
    // explicit content on gets a private list that does.
    const withExplicit = (await viewerLevel(request)) === "explicit";
    const snap = await db().collection("animationSeries").where("status", "==", "approved").limit(200).get();
    const listed = snap.docs.filter((d) => withExplicit || animationMaturity(d.data()) !== "explicit");
    const series = await Promise.all(listed.map(async (d) => {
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
    return Response.json({ series }, {
      headers: { "Cache-Control": withExplicit ? "private, no-store" : "public, max-age=30, s-maxage=60, stale-while-revalidate=300" },
    });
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
    const maturity = ratingFrom(data) ?? "general";
    if (!authorMayRate(maturity, p))
      throw new HttpError(403, "Only creators whose ID we've checked as adults can publish explicit animation.");
    const now = new Date().toISOString();
    const ref = db().collection("animationSeries").doc();
    await ref.create({
      title, synopsis, authorId: caller.uid, creatorName: textField(p.displayName, 90) || "Independent creator",
      posterUrl: "", status: "pending", source: "creator", rightsBasis: data.rightsBasis,
      rightsEvidenceUrl: data.rightsEvidenceUrl, license: textField(data.license, 120),
      licenseUrl: validateEvidenceUrl(data.licenseUrl) ? data.licenseUrl : "",
      attribution: textField(data.attribution, 400),
      genres: cleanGenres(data.genres),
      contentRating: legacyAnimationRating(maturity), maturity,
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
    if ("contentRating" in data || "maturity" in data) {
      const next = ratingFrom(data);
      if (!next) throw new HttpError(400, "Choose an age rating.");
      const admin = caller.profile.isAdmin === true;
      const current = animationMaturity(snap.data());
      // Only an admin lowers a rating once the series is live or an admin has rated it.
      if (!admin && maturityRank(next) < maturityRank(current) && (snap.data()?.status === "approved" || snap.data()?.maturityLockedAt))
        throw new HttpError(403, "Only a moderator can lower this series' rating. Ask support if it's wrong.");
      if (!admin && !authorMayRate(next, caller.profile))
        throw new HttpError(403, "Only creators whose ID we've checked as adults can publish explicit animation.");
      patch.maturity = next;
      patch.contentRating = legacyAnimationRating(next);
      if (admin && caller.uid !== snap.data()?.authorId) patch.maturityLockedAt = new Date().toISOString();
    }
    if ("audioLanguage" in data) patch.audioLanguage = textField(data.audioLanguage, 40);
    if (!Object.keys(patch).length) throw new HttpError(400, "Nothing to update.");
    patch.updatedAt = new Date().toISOString();
    await ref.update(patch);
    return Response.json({ success: true });
  });
}

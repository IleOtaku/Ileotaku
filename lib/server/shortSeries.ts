import type { Firestore } from "firebase-admin/firestore";
import { visibleToViewer, type Maturity } from "@/lib/contentRatings";
import { FieldValue } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import { toPost } from "./feedPool";
import { paidPartsFor } from "./paidShorts";
import type { CreatorPost } from "@/types";
import { NotificationType } from "@/types";
import {
  MAX_PARTS, MAX_SERIES_PER_CREATOR, NEW_PART_DAYS, addWatched, cleanSeriesDescription, cleanSeriesTitle,
  orderParts, partLabel, resumePartFor, seriesPlayerHref, unseenAfterFurthest,
  type ContinueSeriesItem, type SeriesPartSummary, type SeriesViewerState, type ShortSeries,
} from "@/lib/shortSeries";
import { NoticeOutbox } from "./noticePush";

/**
 * Series storage (Admin SDK only; clients go through app/api/series):
 *   shortSeries/{id}                       the series
 *   shortSeries/{id}/followers/{uid}       who follows it
 *   creatorFeed/{postId}.seriesId/seriesTitle/seriesPart   a part
 *   users/{uid}/seriesProgress/{id}        a viewer's watched parts
 * Parts are always filtered to the series owner's own posts, so a post that
 * names someone else's series never shows up in it.
 */
const SERIES = "shortSeries";
const FEED = "creatorFeed";
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const NOTIFY_LIMIT = 500;

export function assertId(value: unknown, what = "id"): string {
  if (typeof value !== "string" || !ID.test(value)) throw new HttpError(400, `Invalid ${what}.`);
  return value;
}

function toSeries(id: string, d: Record<string, unknown>): ShortSeries {
  return {
    id,
    ownerUid: String(d.ownerUid ?? ""),
    ownerName: String(d.ownerName ?? ""),
    ownerHandle: typeof d.ownerHandle === "string" ? d.ownerHandle : null,
    title: String(d.title ?? ""),
    description: String(d.description ?? ""),
    coverUrl: typeof d.coverUrl === "string" ? d.coverUrl : null,
    partCount: typeof d.partCount === "number" ? d.partCount : 0,
    followerCount: typeof d.followerCount === "number" ? Math.max(0, d.followerCount) : 0,
    complete: d.complete === true,
    aiGenerated: d.aiGenerated === true,
    createdAt: String(d.createdAt ?? ""),
    updatedAt: String(d.updatedAt ?? ""),
    lastPartAt: typeof d.lastPartAt === "string" ? d.lastPartAt : null,
  };
}

async function getSeries(db: Firestore, id: string): Promise<ShortSeries> {
  const snap = await db.collection(SERIES).doc(id).get();
  if (!snap.exists || snap.data()?.deleted === true) throw new HttpError(404, "This series doesn't exist.");
  return toSeries(snap.id, snap.data() ?? {});
}

/** A creator's series, most recently updated first. */
export async function listCreatorSeries(db: Firestore, ownerUid: string): Promise<ShortSeries[]> {
  const snap = await db.collection(SERIES).where("ownerUid", "==", ownerUid).limit(MAX_SERIES_PER_CREATOR + 10).get();
  return snap.docs
    .filter((d) => d.data().deleted !== true)
    .map((d) => toSeries(d.id, d.data()))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function createSeries(
  db: Firestore, owner: { uid: string; displayName: string; handle?: string | null },
  input: { title: unknown; description?: unknown; aiGenerated?: unknown }, now = new Date(),
): Promise<ShortSeries> {
  const title = cleanSeriesTitle(input.title);
  if (!title.ok) throw new HttpError(400, title.error);
  const existing = await listCreatorSeries(db, owner.uid);
  if (existing.length >= MAX_SERIES_PER_CREATOR) throw new HttpError(400, `You can run up to ${MAX_SERIES_PER_CREATOR} series.`);
  if (existing.some((s) => s.title.toLowerCase() === title.title.toLowerCase()))
    throw new HttpError(409, "You already have a series with that name.");
  const ref = db.collection(SERIES).doc();
  const iso = now.toISOString();
  const data = {
    ownerUid: owner.uid, ownerName: owner.displayName.slice(0, 80), ownerHandle: owner.handle ?? null,
    title: title.title, description: cleanSeriesDescription(input.description),
    coverUrl: null, partCount: 0, followerCount: 0, complete: false, aiGenerated: input.aiGenerated === true,
    createdAt: iso, updatedAt: iso, lastPartAt: null,
  };
  await ref.create(data);
  return toSeries(ref.id, data);
}

/** Rename, re-describe or mark finished. Only the owner. */
export async function updateSeries(
  db: Firestore, uid: string, id: string,
  patch: { title?: unknown; description?: unknown; complete?: unknown }, now = new Date(),
): Promise<ShortSeries> {
  const series = await getSeries(db, id);
  if (series.ownerUid !== uid) throw new HttpError(403, "Only the creator can change this series.");
  const update: Record<string, unknown> = { updatedAt: now.toISOString() };
  let newTitle: string | null = null;
  if (patch.title !== undefined) {
    const t = cleanSeriesTitle(patch.title);
    if (!t.ok) throw new HttpError(400, t.error);
    if (t.title !== series.title) { update.title = t.title; newTitle = t.title; }
  }
  if (patch.description !== undefined) update.description = cleanSeriesDescription(patch.description);
  if (patch.complete !== undefined) update.complete = patch.complete === true;
  await db.collection(SERIES).doc(id).update(update);
  if (newTitle) {
    // Parts carry the title so the feed can label them without an extra read.
    const parts = await db.collection(FEED).where("seriesId", "==", id).limit(MAX_PARTS).get();
    let batch = db.batch(), n = 0;
    for (const d of parts.docs) {
      if (d.data().uid !== uid) continue;
      batch.update(d.ref, { seriesTitle: newTitle });
      if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); }
    }
    if (n % 400) await batch.commit();
  }
  return { ...series, ...(update as Partial<ShortSeries>) };
}

/**
 * Adds the owner's published video post to the end of their series and tells
 * the series' followers. Returns the new part number.
 */
export async function attachPart(db: Firestore, uid: string, seriesId: string, postId: string, now = new Date()): Promise<{ part: number; series: ShortSeries }> {
  const seriesRef = db.collection(SERIES).doc(seriesId);
  const postRef = db.collection(FEED).doc(postId);
  const iso = now.toISOString();
  const result = await db.runTransaction(async (tx) => {
    const [seriesSnap, postSnap] = await Promise.all([tx.get(seriesRef), tx.get(postRef)]);
    if (!seriesSnap.exists || seriesSnap.data()?.deleted === true) throw new HttpError(404, "This series doesn't exist.");
    if (!postSnap.exists) throw new HttpError(404, "That post doesn't exist.");
    const series = toSeries(seriesSnap.id, seriesSnap.data() ?? {});
    const post = postSnap.data() ?? {};
    if (series.ownerUid !== uid || post.uid !== uid) throw new HttpError(403, "You can only add your own videos to your own series.");
    if (post.isDraft === true) throw new HttpError(400, "Publish the video before adding it to a series.");
    if (post.mediaType !== "video" || typeof post.videoUrl !== "string") throw new HttpError(400, "Only videos can be series parts.");
    if (typeof post.seriesId === "string" && post.seriesId) {
      if (post.seriesId === seriesId) return { part: Number(post.seriesPart) || series.partCount, series, fresh: false };
      throw new HttpError(409, "This video is already part of another series.");
    }
    if (series.complete) throw new HttpError(400, "This series is marked complete. Reopen it from your profile to add more parts.");
    if (series.partCount >= MAX_PARTS) throw new HttpError(400, `A series can have up to ${MAX_PARTS} parts.`);
    const part = series.partCount + 1;
    const poster = [post.videoCoverUrl, post.videoPosterUrl].find((u) => typeof u === "string" && u) as string | undefined;
    tx.update(postRef, { seriesId, seriesTitle: series.title, seriesPart: part });
    tx.update(seriesRef, {
      partCount: part, updatedAt: iso, lastPartAt: iso,
      ...(series.coverUrl || !poster ? {} : { coverUrl: poster }),
      ...(post.aiGenerated === true && !series.aiGenerated ? { aiGenerated: true } : {}),
    });
    return {
      part, fresh: true,
      series: { ...series, partCount: part, updatedAt: iso, lastPartAt: iso, coverUrl: series.coverUrl ?? poster ?? null },
    };
  });
  if (result.fresh) await notifyFollowers(db, result.series, result.part, now).catch(() => {});
  return { part: result.part, series: result.series };
}

async function notifyFollowers(db: Firestore, series: ShortSeries, part: number, now: Date) {
  const followers = await db.collection(SERIES).doc(series.id).collection("followers").limit(NOTIFY_LIMIT).get();
  const iso = now.toISOString();
  let batch = db.batch(), n = 0;
  const notices = new NoticeOutbox();
  for (const f of followers.docs) {
    if (f.id === series.ownerUid) continue;
    notices.write(batch, db.collection("users").doc(f.id), {
      uid: f.id, type: NotificationType.NEW_SERIES_PART,
      title: `New: ${series.title} · ${partLabel(part)}`,
      body: `${series.ownerName} just posted ${partLabel(part).toLowerCase()} of a series you follow.`,
      actionURL: seriesPlayerHref(series.id, part), ...(series.coverUrl ? { imageURL: series.coverUrl } : {}),
      isRead: false, createdAt: iso,
    });
    if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); }
  }
  if (n % 400) await batch.commit();
  await notices.flush();
}

async function viewerState(db: Firestore, seriesId: string, viewerUid: string | undefined, partCount: number): Promise<SeriesViewerState> {
  if (!viewerUid) return { following: false, watched: [], lastPart: null, resumePart: 1 };
  const [followSnap, progressSnap] = await Promise.all([
    db.collection(SERIES).doc(seriesId).collection("followers").doc(viewerUid).get(),
    db.collection("users").doc(viewerUid).collection("seriesProgress").doc(seriesId).get(),
  ]);
  const progress = progressSnap.data() ?? {};
  const watched = addWatched(progress.watched, 0).filter((n) => n <= partCount);
  return {
    following: followSnap.exists,
    watched,
    lastPart: typeof progress.lastPart === "number" ? progress.lastPart : null,
    resumePart: resumePartFor(watched, partCount),
  };
}

/** A series with its parts in order (full posts for the player) and this viewer's progress. */
export async function loadSeries(db: Firestore, seriesId: string, viewerUid?: string, viewerLevel: Maturity = "general", viewerProfile?: Record<string, unknown>): Promise<{
  series: ShortSeries; parts: SeriesPartSummary[]; posts: CreatorPost[]; viewer: SeriesViewerState;
}> {
  const series = await getSeries(db, seriesId);
  const [owner, snap] = await Promise.all([
    db.collection("users").doc(series.ownerUid).get(),
    db.collection(FEED).where("seriesId", "==", seriesId).limit(MAX_PARTS).get(),
  ]);
  const ownerData = owner.data() ?? {};
  const suspended = typeof ownerData.suspendedUntil === "string" && new Date(ownerData.suspendedUntil).getTime() > Date.now();
  if (!owner.exists || ownerData.isBanned === true || suspended) throw new HttpError(404, "This series isn't available.");
  const raw = snap.docs
    .map((d) => toPost(d.id, d.data()))
    // A paid part has no public video link (it lives in creatorFeedPaid); it's still a part.
    .filter((p) => p.uid === series.ownerUid && !p.isDraft && p.mediaType === "video" && (typeof p.videoUrl === "string" || p.paidMedia === true));
  // Parts above the viewer's age level, removed or awaiting approval are left out.
  const ordered = orderParts(visibleToViewer(raw, viewerLevel, viewerUid));
  const paid = await paidPartsFor(db, series.ownerUid, ownerData, ordered as never,
    viewerUid ? { uid: viewerUid, profile: viewerProfile ?? {} } : null);
  const paidFields = (id: string) => {
    const info = paid.get(id);
    return info ? { paidPrice: info.price, paidAccess: info.access } : {};
  };
  const posts = ordered.map(({ part, ...p }) => ({
    ...(p as CreatorPost), seriesPart: part, seriesTitle: series.title, ...paidFields(p.id),
    isVerified: ownerData.isVerified === true, isAdmin: ownerData.isAdmin === true, isFounder: ownerData.isFounder === true,
  }) as CreatorPost);
  const parts: SeriesPartSummary[] = ordered.map((p) => ({
    postId: p.id, part: p.part,
    posterUrl: p.videoCoverUrl || p.videoPosterUrl || null,
    duration: typeof p.videoDuration === "number" ? p.videoDuration : null,
    caption: (p.content ?? "").slice(0, 140),
    createdAt: p.createdAt, viewCount: p.viewCount ?? 0, ...paidFields(p.id),
  }));
  const fixed = { ...series, partCount: parts.length };
  return { series: fixed, parts, posts, viewer: await viewerState(db, seriesId, viewerUid, parts.length) };
}

export async function setFollow(db: Firestore, uid: string, seriesId: string, follow: boolean, now = new Date()): Promise<boolean> {
  const seriesRef = db.collection(SERIES).doc(seriesId);
  const followerRef = seriesRef.collection("followers").doc(uid);
  const mineRef = db.collection("users").doc(uid).collection("followedSeries").doc(seriesId);
  return db.runTransaction(async (tx) => {
    const [s, f] = await Promise.all([tx.get(seriesRef), tx.get(followerRef)]);
    if (!s.exists || s.data()?.deleted === true) throw new HttpError(404, "This series doesn't exist.");
    if (follow && !f.exists) {
      tx.set(followerRef, { uid, at: now.toISOString() });
      tx.set(mineRef, { seriesId, at: now.toISOString() });
      tx.update(seriesRef, { followerCount: FieldValue.increment(1) });
    } else if (!follow && f.exists) {
      tx.delete(followerRef);
      tx.delete(mineRef);
      tx.update(seriesRef, { followerCount: FieldValue.increment(-1) });
    }
    return follow;
  });
}

/** Records that the viewer watched a part (by position). */
export async function recordProgress(db: Firestore, uid: string, seriesId: string, part: number, now = new Date()): Promise<SeriesViewerState> {
  if (!Number.isInteger(part) || part < 1 || part > MAX_PARTS) throw new HttpError(400, "Invalid part.");
  const series = await getSeries(db, seriesId);
  const ref = db.collection("users").doc(uid).collection("seriesProgress").doc(seriesId);
  const watched = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const next = addWatched(snap.data()?.watched, part);
    tx.set(ref, { seriesId, watched: next, lastPart: part, partCountSeen: series.partCount, updatedAt: now.toISOString() }, { merge: true });
    return next;
  });
  return { following: false, watched, lastPart: part, resumePart: resumePartFor(watched, series.partCount) };
}

/** Series the viewer started and hasn't finished (or that have new parts), most recent first. */
export async function continueWatching(db: Firestore, uid: string, limit = 8): Promise<ContinueSeriesItem[]> {
  const progress = await db.collection("users").doc(uid).collection("seriesProgress").orderBy("updatedAt", "desc").limit(20).get();
  if (progress.empty) return [];
  const refs = progress.docs.map((d) => db.collection(SERIES).doc(d.id));
  const seriesSnaps = await db.getAll(...refs);
  const out: ContinueSeriesItem[] = [];
  const newCutoff = Date.now() - NEW_PART_DAYS * 86_400_000;
  for (let i = 0; i < seriesSnaps.length && out.length < limit; i++) {
    const snap = seriesSnaps[i];
    if (!snap.exists || snap.data()?.deleted === true) continue;
    const s = toSeries(snap.id, snap.data() ?? {});
    const watched = addWatched(progress.docs[i].data().watched, 0).filter((n) => n <= s.partCount);
    const remaining = unseenAfterFurthest(watched, s.partCount);
    if (remaining <= 0) continue;
    const recent = s.lastPartAt && new Date(s.lastPartAt).getTime() > newCutoff;
    out.push({
      seriesId: s.id, title: s.title, coverUrl: s.coverUrl, ownerName: s.ownerName,
      nextPart: resumePartFor(watched, s.partCount), partCount: s.partCount,
      newParts: recent ? Math.min(remaining, Math.max(0, s.partCount - Number(progress.docs[i].data().partCountSeen ?? s.partCount))) : 0,
    });
  }
  return out;
}

import "server-only";
import { FieldValue, type DocumentData, type Firestore } from "firebase-admin/firestore";
import { HttpError } from "./firebaseAdmin";
import { profileWithMonetization } from "./monetization";
import { loadAuthor, priceOfShortPart, unlockedSet } from "./paidEpisodes";
import { accessFor, unlockInTx, type UnlockResult, type Viewer } from "./paidUnlock";
import { cloudCredentials, protectVideo, publicIdFromVideoUrl, signedVideoLink, stillFromVideo, type CloudCredentials } from "./protectedVideo";
import { visibleToViewer, viewerMaturity } from "@/lib/contentRatings";
import { coinsLabel, priceProblem, shortUnlockId, type PaidAccess } from "@/lib/paidMedia";

/**
 * Paid AI Shorts series parts (docs/paid-episodes.md). A part is a creatorFeed post; once its
 * creator prices it, its video goes private and its original link moves to the server-only
 * creatorFeedPaid/{postId}. The post itself keeps a cover, its caption and `paidMedia: true`, so it
 * still shows up in the series (locked) and on the creator's profile, but never plays in the feed.
 */

const FEED = "creatorFeed";
const PAID = "creatorFeedPaid";
const SERIES = "shortSeries";
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface PaidPartInfo {
  postId: string;
  price: number;
  access: PaidAccess;
}

function assertPostId(value: unknown): string {
  if (typeof value !== "string" || !ID.test(value)) throw new HttpError(400, "Invalid part.");
  return value;
}

/** Price, and whether each viewer can watch, for the parts of one series (owner's posts only). */
export async function paidPartsFor(
  db: Firestore, ownerUid: string, owner: DocumentData | null, posts: Array<{ id: string } & DocumentData>, viewer: Viewer | null,
): Promise<Map<string, PaidPartInfo>> {
  const paid = posts.filter((p) => p.paidMedia === true);
  const out = new Map<string, PaidPartInfo>();
  if (paid.length === 0) return out;
  const author = owner ? await profileWithMonetization(db, ownerUid, owner) : null;
  const prices = new Map(paid.map((p) => [p.id, priceOfShortPart(p, author)]));
  const unlocked = await unlockedSet(db, viewer?.uid, paid.filter((p) => (prices.get(p.id) ?? 0) > 0).map((p) => shortUnlockId(p.id)));
  for (const p of paid) {
    const price = prices.get(p.id) ?? 0;
    out.set(p.id, { postId: p.id, price, access: accessFor(viewer, { price, creatorUid: ownerUid }, unlocked.has(shortUnlockId(p.id))) });
  }
  return out;
}

/** A published paid part this viewer may see at all (not removed, not a draft, rating allowed). */
async function readPaidPart(db: Firestore, postId: string, viewer: Viewer | null) {
  const snap = await db.collection(FEED).doc(postId).get();
  if (!snap.exists) throw new HttpError(404, "This part doesn't exist.");
  const post = { ...(snap.data() ?? {}), id: snap.id } as DocumentData & { id: string };
  if (post.paidMedia !== true) throw new HttpError(400, "This part plays in the feed as normal.");
  if (post.isDraft === true) throw new HttpError(404, "This part isn't published.");
  const [visible] = visibleToViewer([post as never], viewerMaturity(viewer?.profile ?? null), viewer?.uid);
  if (!visible) throw new HttpError(403, "This part isn't available to you.");
  return post;
}

/**
 * The owner sets a part's price. 0 makes it free (it stays private and plays through signed
 * links). The first time a part is priced, its video is made private: a cover still is saved,
 * the asset is switched to authenticated delivery and the public link is removed from the post.
 */
export async function pricePart(
  db: Firestore, caller: Viewer, seriesId: string, postIdRaw: unknown, coins: unknown,
  deps: { creds?: () => CloudCredentials; fetcher?: typeof fetch; now?: Date } = {},
): Promise<{ price: number; paidMedia: boolean }> {
  const postId = assertPostId(postIdRaw);
  const [seriesSnap, postSnap] = await Promise.all([db.collection(SERIES).doc(seriesId).get(), db.collection(FEED).doc(postId).get()]);
  if (!seriesSnap.exists || seriesSnap.data()?.deleted === true) throw new HttpError(404, "This series doesn't exist.");
  if (!postSnap.exists) throw new HttpError(404, "That part doesn't exist.");
  const post = postSnap.data() ?? {};
  if (seriesSnap.data()?.ownerUid !== caller.uid || post.uid !== caller.uid || post.seriesId !== seriesId)
    throw new HttpError(403, "You can only price parts of your own series.");
  if (post.isDraft === true || post.moderationRemovedAt) throw new HttpError(400, "Only published parts can be priced.");
  if (post.mediaType !== "video") throw new HttpError(400, "Only video parts can be priced.");
  const author = await profileWithMonetization(db, caller.uid, caller.profile);
  const problem = priceProblem("short", post.seriesPart, coins, author);
  if (problem) throw new HttpError(400, problem);
  const price = coins as number;
  const at = (deps.now ?? new Date()).toISOString();

  if (post.paidMedia === true || price === 0) {
    if (post.paidMedia === true) await postSnap.ref.update({ paidCoins: price });
    return { price, paidMedia: post.paidMedia === true };
  }

  const creds = (deps.creds ?? cloudCredentials)();
  const videoUrl = typeof post.videoUrl === "string" ? post.videoUrl : "";
  const publicId = (typeof post.videoPublicId === "string" && ID_PATH.test(post.videoPublicId) ? post.videoPublicId : null)
    ?? publicIdFromVideoUrl(videoUrl, creds.cloud);
  if (!videoUrl || !publicId) throw new HttpError(400, "Only videos uploaded to ÍléOtaku can be paid.");

  // The part's own sound would stop working for anyone else who used it.
  const soundRef = typeof post.soundId === "string" && ID.test(post.soundId) ? db.collection("sounds").doc(post.soundId) : null;
  const sound = soundRef ? await soundRef.get() : null;
  const ownSound = !!sound?.exists && sound.data()?.postId === postId && sound.data()?.source === "video_upload";
  if (ownSound && Number(sound!.data()?.usageCount) > 1)
    throw new HttpError(409, "Other videos use this part's sound, so it can't be made paid.");

  const fetcher = deps.fetcher ?? fetch;
  const cover = typeof post.videoCoverUrl === "string" && post.videoCoverUrl.includes("/image/upload/")
    ? post.videoCoverUrl
    : await stillFromVideo(publicId, `paid-covers/${caller.uid}/${postId}`, creds, fetcher, Date.parse(at));
  const { format } = await protectVideo(publicId, creds, fetcher, Date.parse(at));

  const batch = db.batch();
  batch.set(db.collection(PAID).doc(postId), { uid: caller.uid, seriesId, videoUrl, publicId, format, protectedAt: at });
  batch.update(postSnap.ref, {
    paidMedia: true, paidCoins: price, paidAt: at, videoCoverUrl: cover,
    videoUrl: FieldValue.delete(), videoPosterUrl: FieldValue.delete(),
    // The post's own sound is an audio rendition of the (now private) video (lib/sounds.ts).
    ...(typeof post.soundUrl === "string" && post.soundUrl.includes("/video/upload/") && post.soundUrl.includes(publicId) ? { soundUrl: FieldValue.delete() } : {}),
  });
  if (ownSound) batch.update(soundRef!, { isPublic: false });
  await batch.commit();
  return { price, paidMedia: true };
}

const ID_PATH = /^[A-Za-z0-9_/-]{1,350}$/;

/** A signed, expiring link for a paid part the viewer may watch; 401/402 with the price otherwise. */
export async function partPlayback(db: Firestore, viewer: Viewer | null, postIdRaw: unknown, creds: () => CloudCredentials = cloudCredentials) {
  const postId = assertPostId(postIdRaw);
  const post = await readPaidPart(db, postId, viewer);
  const author = await loadAuthor(db, post.uid);
  const price = priceOfShortPart(post, author);
  const unlocked = await unlockedSet(db, viewer?.uid, price > 0 ? [shortUnlockId(postId)] : []);
  const access = accessFor(viewer, { price, creatorUid: String(post.uid) }, unlocked.has(shortUnlockId(postId)));
  if (access === "locked") {
    throw Object.assign(new HttpError(viewer ? 402 : 401, viewer ? `Unlock this part for ${coinsLabel(price)}.` : "Sign in to unlock this part."), { price });
  }
  const media = await db.collection(PAID).doc(postId).get();
  if (!media.exists) throw new HttpError(404, "This part's video is unavailable.");
  const link = signedVideoLink(String(media.data()?.publicId ?? ""), String(media.data()?.format ?? "mp4"), creds());
  return { access, url: link.url, expiresAt: link.expiresAt };
}

/** Unlocks a paid part with coins or Platinum credits; the price always comes from the server. */
export async function unlockPart(db: Firestore, viewer: Viewer, postIdRaw: unknown, method: "coins" | "credits"): Promise<UnlockResult> {
  const postId = assertPostId(postIdRaw);
  await readPaidPart(db, postId, viewer); // rating and publish checks before any money moves
  const postRef = db.collection(FEED).doc(postId);
  return db.runTransaction(async (tx) => {
    const postSnap = await tx.get(postRef);
    const post = postSnap.data() ?? {};
    if (!postSnap.exists || post.paidMedia !== true || post.isDraft === true) throw new HttpError(404, "This part isn't available.");
    const seriesId = typeof post.seriesId === "string" && ID.test(post.seriesId) ? post.seriesId : "";
    const creatorUid = String(post.uid ?? "");
    const [seriesSnap, authorSnap, mediaSnap] = await Promise.all([
      seriesId ? tx.get(db.collection(SERIES).doc(seriesId)) : Promise.resolve(null),
      creatorUid ? tx.get(db.collection("users").doc(creatorUid)) : Promise.resolve(null),
      tx.get(db.collection(PAID).doc(postId)),
    ]);
    if (!seriesSnap?.exists || seriesSnap.data()?.ownerUid !== creatorUid) throw new HttpError(404, "This part isn't in a series.");
    // Only a part the server actually protected can be sold (its private video is on record).
    if (!mediaSnap.exists || mediaSnap.data()?.uid !== creatorUid) throw new HttpError(404, "This part's video is unavailable.");
    const author = authorSnap?.exists ? await profileWithMonetization(db, creatorUid, authorSnap.data(), tx) : null;
    const price = priceOfShortPart(post, author);
    return unlockInTx(tx, db, viewer, {
      kind: "short", unlockId: shortUnlockId(postId), price, creatorUid, author,
      workId: seriesId, workTitle: String(seriesSnap.data()?.title ?? ""),
      refs: { seriesId, postId, part: Number(post.seriesPart) || 0 },
    }, method);
  });
}

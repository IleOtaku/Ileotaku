import { FieldValue, type DocumentData, type Firestore, type Transaction } from "firebase-admin/firestore";
import {
  CREATOR_AUDIENCE_COLLECTION, MONETIZATION_COLLECTION, evaluateMonetization, withMonetizationRecord,
  type MonetizationEvidence, type MonetizationRecord,
} from "@/lib/monetization";

export function monetizationRef(db: Firestore, uid: string) {
  return db.collection(MONETIZATION_COLLECTION).doc(uid);
}

/** The author's profile with `monetized` from the server record (one extra read, inside `tx` if given). */
export async function profileWithMonetization(
  db: Firestore, uid: string, profile: DocumentData | null | undefined, tx?: Transaction,
): Promise<(DocumentData & { monetized: boolean }) | null> {
  if (!profile || !uid) return null;
  const ref = monetizationRef(db, uid);
  const snap = tx ? await tx.get(ref) : await ref.get();
  return withMonetizationRecord(profile, snap.exists ? (snap.data() as MonetizationRecord) : null);
}

/**
 * Count `viewerUid` once, ever, in `creatorUid`'s audience. Called by the server when someone other
 * than the author is delivered a chapter, finishes an episode or finishes a video. Best effort: it
 * never blocks the read or view it's attached to.
 */
export async function countAudience(db: Firestore, creatorUid: string, viewerUid: string, via: "chapter" | "episode" | "video"): Promise<boolean> {
  if (!creatorUid || !viewerUid || creatorUid === viewerUid) return false;
  const root = db.collection(CREATOR_AUDIENCE_COLLECTION).doc(creatorUid);
  try {
    await root.collection("people").doc(viewerUid).create({ via, at: new Date().toISOString() });
  } catch (error) {
    if ((error as { code?: number }).code !== 6) console.error("[creator audience]", error);
    return false; // already counted (or failed; either way, don't count twice)
  }
  await root.set({ count: FieldValue.increment(1), updatedAt: new Date().toISOString() }, { merge: true })
    .catch((error) => console.error("[creator audience count]", error));
  return true;
}

export async function monetizationEvidence(db: Firestore, uid: string, profile: DocumentData): Promise<MonetizationEvidence> {
  const audience = await db.collection(CREATOR_AUDIENCE_COLLECTION).doc(uid).get();
  const followers = Array.isArray(profile.followers) ? new Set(profile.followers.filter((f: unknown) => typeof f === "string" && f !== uid)).size : 0;
  const count = audience.data()?.count;
  return {
    createdAt: String(profile.createdAt ?? ""),
    followers,
    audience: Number.isSafeInteger(count) && count > 0 ? count : 0,
  };
}

export async function monetizationStatus(db: Firestore, uid: string, profile: DocumentData) {
  const [record, evidence] = await Promise.all([monetizationRef(db, uid).get(), monetizationEvidence(db, uid, profile)]);
  const rec = record.exists ? (record.data() as MonetizationRecord) : null;
  return { ...evaluateMonetization(profile, evidence, rec), record: rec, evidence };
}

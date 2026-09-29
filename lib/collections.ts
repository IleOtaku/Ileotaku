/**
 * Missing Features sprint — Part 2: Collections / reading lists. A `collections/{id}` document per
 * list, owned by one user, holding an ordered array of workIds. Separate from (and additive to) the
 * profile's own flat `readingList` array that Continue Reading and the Library tab already read
 * from — a work can be in the overall library AND in any number of named collections at once.
 */
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "./firebase";
import { logError } from "./errorLogger";
import type { Collection } from "@/types";

const COLLECTIONS = "collections";

function collectionFollowDoc(collectionId: string, uid: string) {
  return doc(db, COLLECTIONS, collectionId, "followers", uid);
}

/** Public-collection "Follow" — mirrors lib/bookmarks.ts's bookmarks/{workId}/users/{uid} shape. */
export async function followCollection(collectionId: string, uid: string): Promise<void> {
  await setDoc(collectionFollowDoc(collectionId, uid), { uid, followedAt: new Date().toISOString() });
}

export async function unfollowCollection(collectionId: string, uid: string): Promise<void> {
  await deleteDoc(collectionFollowDoc(collectionId, uid));
}

export async function isFollowingCollection(collectionId: string, uid: string): Promise<boolean> {
  const snap = await getDoc(collectionFollowDoc(collectionId, uid));
  return snap.exists();
}

export function subscribeToCollectionFollowerCount(collectionId: string, callback: (count: number) => void): Unsubscribe {
  return onSnapshot(
    collection(db, COLLECTIONS, collectionId, "followers"),
    (snap) => callback(snap.size),
    () => callback(0)
  );
}

export async function createCollection(
  uid: string,
  name: string,
  description?: string,
  isPublic = false
): Promise<string> {
  try {
    const now = new Date().toISOString();
    const ref = await addDoc(collection(db, COLLECTIONS), {
      uid,
      name: name.trim().slice(0, 80),
      ...(description ? { description: description.trim().slice(0, 300) } : {}),
      workIds: [],
      isPublic,
      createdAt: now,
      updatedAt: now,
    });
    return ref.id;
  } catch (error) {
    await logError(error, { operation: "collections.createCollection", uid });
    throw error;
  }
}

export async function renameCollection(
  collectionId: string,
  name: string,
  description?: string,
  isPublic?: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, COLLECTIONS, collectionId), {
      name: name.trim().slice(0, 80),
      ...(description !== undefined ? { description: description.trim().slice(0, 300) } : {}),
      ...(isPublic !== undefined ? { isPublic } : {}),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    await logError(error, { operation: "collections.renameCollection", collectionId });
    throw error;
  }
}

export async function addToCollection(collectionId: string, workId: string): Promise<void> {
  try {
    await updateDoc(doc(db, COLLECTIONS, collectionId), {
      workIds: arrayUnion(workId),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    await logError(error, { operation: "collections.addToCollection", collectionId, workId });
    throw error;
  }
}

export async function removeFromCollection(collectionId: string, workId: string): Promise<void> {
  try {
    await updateDoc(doc(db, COLLECTIONS, collectionId), {
      workIds: arrayRemove(workId),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    await logError(error, { operation: "collections.removeFromCollection", collectionId, workId });
    throw error;
  }
}

/** Owner-only reorder — the whole array is replaced, since a drag-reorder already has the full
 * next order client-side. */
export async function reorderCollection(collectionId: string, workIds: string[]): Promise<void> {
  try {
    await updateDoc(doc(db, COLLECTIONS, collectionId), { workIds, updatedAt: new Date().toISOString() });
  } catch (error) {
    await logError(error, { operation: "collections.reorderCollection", collectionId });
    throw error;
  }
}

export async function deleteCollection(collectionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, COLLECTIONS, collectionId));
  } catch (error) {
    await logError(error, { operation: "collections.deleteCollection", collectionId });
    throw error;
  }
}

export async function getCollection(collectionId: string): Promise<Collection | null> {
  try {
    const snap = await getDoc(doc(db, COLLECTIONS, collectionId));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as Collection) : null;
  } catch (error) {
    await logError(error, { operation: "collections.getCollection", collectionId });
    return null;
  }
}

/** Every collection `uid` owns (public and private), newest-updated first — powers the profile's
 * Collections tab and the bookmark flow's "Add to collection" sheet. */
export async function getUserCollections(uid: string): Promise<Collection[]> {
  try {
    const snap = await getDocs(query(collection(db, COLLECTIONS), where("uid", "==", uid), orderBy("updatedAt", "desc")));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Collection);
  } catch (error) {
    await logError(error, { operation: "collections.getUserCollections", uid });
    return [];
  }
}

/** Only the public ones — for a public profile page viewed by someone else. */
export async function getPublicCollections(uid: string): Promise<Collection[]> {
  try {
    const snap = await getDocs(
      query(collection(db, COLLECTIONS), where("uid", "==", uid), where("isPublic", "==", true), orderBy("updatedAt", "desc"))
    );
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Collection);
  } catch (error) {
    await logError(error, { operation: "collections.getPublicCollections", uid });
    return [];
  }
}

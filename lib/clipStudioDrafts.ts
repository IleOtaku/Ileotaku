import type { StudioClip, StudioSettings } from "./clipStudio";
export interface ClipDraft {
  clips: Omit<StudioClip, "url">[];
  settings: StudioSettings;
  savedAt: number;
}

async function database() {
  if (!window.indexedDB)
    throw new Error("This browser cannot save video edits on this device.");
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ileotaku-clip-studio", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("drafts");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error("Video draft storage is unavailable."));
  });
}

export async function saveClipDraft(
  uid: string,
  clips: StudioClip[],
  settings: StudioSettings,
) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("drafts", "readwrite");
      transaction
        .objectStore("drafts")
        .put(
          {
            clips: clips.map(({ url: _url, ...clip }) => clip),
            settings,
            savedAt: Date.now(),
          } satisfies ClipDraft,
          uid,
        );
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () =>
        reject(
          new Error(
            "Not enough device storage to save this edit. Try fewer or smaller clips.",
          ),
        );
    });
  } finally {
    db.close();
  }
}

export async function getClipDraft(uid: string): Promise<ClipDraft | null> {
  const db = await database();
  try {
    return await new Promise<ClipDraft | null>((resolve, reject) => {
      const request = db
        .transaction("drafts", "readonly")
        .objectStore("drafts")
        .get(uid);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () =>
        reject(new Error("Couldn't read the saved edit."));
    });
  } finally {
    db.close();
  }
}

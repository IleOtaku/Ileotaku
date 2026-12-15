import type { DocumentData, DocumentReference } from "firebase-admin/firestore";
import { NOTIFICATION_PREFERENCE_KEYS, noticeMuted } from "@/lib/notificationPreferences";

export type StoredNotice = { type?: unknown; title?: unknown; body?: unknown; actionURL?: unknown };
type Target = { uid: string; id: string; notice: StoredNotice };

function errorCode(error: unknown) {
  return String((error as { code?: string })?.code || "failed").slice(0, 100);
}

/**
 * Sends a notification the server already stored to the recipient's phones. It uses the same
 * dispatch id as the client-triggered route, so a notification is never pushed twice. Never throws:
 * a missed push must not fail the action that created the notification.
 */
export async function pushNotice(uid: string, id: string, notice: StoredNotice, options: { checkReceipts?: boolean } = {}): Promise<boolean> {
  try {
    const type = String(notice.type ?? "ANNOUNCEMENT"), title = String(notice.title ?? "").trim().slice(0, 120);
    if (!uid || !id || !title) return false;
    // Loaded lazily so modules that only record notices don't pull in the messaging SDK.
    const [{ adminDb }, { sendNativePush }] = await Promise.all([import("./firebaseAdmin"), import("./nativePush")]);
    if (NOTIFICATION_PREFERENCE_KEYS[type]) {
      const user = await adminDb().collection("users").doc(uid).get();
      if (noticeMuted(type, user.data()?.notificationPreferences)) return false;
    }
    const url = typeof notice.actionURL === "string" && notice.actionURL ? notice.actionURL : "/notifications";
    const response = await sendNativePush({
      targetUid: uid, type, title, message: String(notice.body ?? "").slice(0, 500), url,
      dispatchId: "notif:" + uid + ":" + id, checkReceipts: options.checkReceipts,
    });
    return response.ok;
  } catch (error) {
    console.error("[notice push]", errorCode(error));
    return false;
  }
}

/** Pushes many stored notifications a few at a time (followers of a series, every admin). */
export async function pushNotices(targets: Target[], concurrency = 8): Promise<number> {
  let next = 0, sent = 0;
  const worker = async () => {
    while (next < targets.length) {
      const target = targets[next++]!;
      if (await pushNotice(target.uid, target.id, target.notice, { checkReceipts: false })) sent++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, worker));
  return sent;
}

type Writer = { set(ref: DocumentReference, data: DocumentData): unknown };
/** Collects notifications written inside a transaction or batch, to push once the write commits. */
export class NoticeOutbox {
  private items: Target[] = [];
  /** Call at the start of a transaction body: a retried attempt replaces the earlier attempt's notices. */
  reset() { this.items = []; }
  write(writer: Writer, user: DocumentReference, notice: DocumentData & StoredNotice, id?: string): DocumentReference {
    const ref = id ? user.collection("notifications").doc(id) : user.collection("notifications").doc();
    writer.set(ref, notice);
    this.items.push({ uid: user.id, id: ref.id, notice });
    return ref;
  }
  /** Push everything written so far. Call only after the transaction or batch committed. */
  flush(): Promise<number> { const items = this.items; this.items = []; return pushNotices(items); }
}

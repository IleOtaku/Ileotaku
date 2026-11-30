import {
  addDoc,
  arrayRemove,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { auth, db } from "./firebase";
import { logError } from "./errorLogger";
import { NotificationType, type AppNotification, type NotificationCategoryPreferences } from "@/types";

function notificationsCollection(uid: string) {
  return collection(db, "users", uid, "notifications");
}

/** Maps a NotificationType to the Settings → Notifications preference key that gates its push
 * delivery — see NotificationCategoryPreferences' own doc comment. A type with no entry here
 * (moderation actions, Platinum billing notices, achievements, ...) is never suppressible: it
 * always sends, the same as before this preference system existed. */
const PUSH_PREFERENCE_KEY: Partial<Record<NotificationType, keyof NotificationCategoryPreferences>> = {
  [NotificationType.NEW_CHAPTER]: "newChapterFollowedCreator",
  [NotificationType.COMMENT_REPLY]: "commentReply",
  [NotificationType.NEW_FOLLOWER]: "newFollower",
  [NotificationType.GROUP_MENTION]: "mention",
  [NotificationType.WORK_APPROVED]: "workApprovedRejected",
  [NotificationType.WORK_REJECTED]: "workApprovedRejected",
  [NotificationType.COINS_RECEIVED]: "tipReceived",
  [NotificationType.ANNOUNCEMENT]: "announcements",
  [NotificationType.PROFILE_VISIT]: "profileVisit",
  [NotificationType.POST_LIKE]: "postLike",
  [NotificationType.POST_REPOST]: "postLike",
};

/** Whether `type`'s push should actually go out for a profile carrying `prefs` — absent
 * preferences (the whole object, or just this one key) default to "on", per the spec's "not set
 * = default all on". The in-app notification (already written by the time this is checked) is
 * never gated by this, only the device push. */
function isPushEnabled(type: NotificationType, prefs: NotificationCategoryPreferences | undefined): boolean {
  const key = PUSH_PREFERENCE_KEY[type];
  if (!key) return true;
  return prefs?.[key] !== false;
}

/** Delivers one push notification to every FCM token on `uid`'s profile via
 * app/api/notifications/send/route.ts (a plain server-side fetch, not a Cloud Function — see
 * that route's own comment for why). Best-effort: a delivery failure never blocks the in-app
 * notification this always accompanies. A token the API reports as no-longer-registered is
 * pruned from the profile so it isn't retried on the next notification. */
export async function sendPushToUser(uid: string, type: NotificationType, title: string, body: string, url: string, proof?: { notificationId?: string; conversationId?: string; messageId?: string }): Promise<void> {
  try {
    const snap = await getDoc(doc(db, "users", uid));
    if (!snap.exists()) return;
    if (!isPushEnabled(type, snap.data().notificationPreferences)) return;
    const tokens: string[] = snap.data().fcmTokens ?? [];
    const pushSender = auth.currentUser;
    const nativeDelivery = (async () => {
    if (pushSender) {
      const pushBearer = await pushSender.getIdToken();
      const response = await fetch( '/api/notifications/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pushBearer}` }, body: JSON.stringify({ targetUid: uid, native: true, type, ...proof }) });
      if (!response.ok) throw Error('Device notification delivery failed (' + response.status + ').');
    }
    })().catch(error => { console.warn('[native push]', error instanceof Error ? error.message : 'Delivery failed'); });
    if (tokens.length === 0) { await nativeDelivery; return; }

    const sender = auth.currentUser;
    if (!sender) return;
    const bearer = await sender.getIdToken();
    const results = await Promise.all(
      tokens.map(async (token) => {
        try {
          const res = await fetch("/api/notifications/send", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
            body: JSON.stringify({ targetUid: uid, token, title, body, url, type, ...proof }),
          });
          const data = await res.json().catch(() => ({}));
          return { token, notRegistered: data?.notRegistered === true };
        } catch {
          return { token, notRegistered: false };
        }
      })
    );

    await nativeDelivery;
    const staleTokens = results.filter((r) => r.notRegistered).map((r) => r.token);
    if (staleTokens.length > 0) {
      await updateDoc(doc(db, "users", uid), { fcmTokens: arrayRemove(...staleTokens) }).catch(() => {});
    }
  } catch {
    // Non-fatal — push delivery is a bonus on top of the in-app notification, never a
    // requirement for it.
  }
}

/** Writes one new notification to users/{uid}/notifications, then best-effort delivers it as a
 * device push. Any signed-in user may call this for any target uid — it's how cross-user events
 * (a follow, a reply, a tip) notify someone else; read/update/delete stay locked to the
 * notification's own owner (see firestore.rules). */
export async function createNotification(
  uid: string,
  type: NotificationType,
  title: string,
  body: string,
  actionURL: string,
  imageURL?: string
): Promise<void> {
  const notification = await addDoc(notificationsCollection(uid), {
    type,
    title,
    body,
    actionURL,
    ...(imageURL ? { imageURL } : {}),
    isRead: false,
    createdAt: new Date().toISOString(),
  });
  await sendPushToUser(uid, type, title, body, actionURL, { notificationId: notification.id });
}

export async function markAsRead(uid: string, notifId: string): Promise<void> {
  await updateDoc(doc(db, "users", uid, "notifications", notifId), { isRead: true });
}

/** Batch-marks every currently-unread notification as read in one write. */
export async function markAllAsRead(uid: string): Promise<void> {
  const q = query(notificationsCollection(uid), where("isRead", "==", false));
  const snap = await getDocs(q);
  if (snap.empty) return;
  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.update(d.ref, { isRead: true }));
  await batch.commit();
}

export async function deleteNotification(uid: string, notifId: string): Promise<void> {
  await deleteDoc(doc(db, "users", uid, "notifications", notifId));
}

/** Beta feedback: "PWA app icon notification dot" — the Badging API shows a plain dot (never a
 * number) on the installed app's icon, same "something's new" signal as the navbar's breathing
 * dot rather than a numeric count. Support is spotty (mainly Android Chrome; iOS Safari only
 * partially) — `'setAppBadge' in navigator` is the feature check, and a rejected promise (denied,
 * unsupported context, etc.) is swallowed since this is a bonus indicator, never load-bearing. */
export async function updateAppBadge(count: number): Promise<void> {
  if (!("setAppBadge" in navigator)) return;
  try {
    if (count > 0) await (navigator as unknown as { setAppBadge: (n?: number) => Promise<void> }).setAppBadge(1);
    else await (navigator as unknown as { clearAppBadge: () => Promise<void> }).clearAppBadge();
  } catch {
    // Unsupported/denied — badge is a bonus, never required.
  }
}

/* ---------------------------- Series subscriptions (Missing Features sprint, Part 11) ---------------------------- */

function seriesSubscriptionDoc(uid: string, workId: string) {
  return doc(db, "users", uid, "seriesSubscriptions", workId);
}

/** "🔔 Notify me" on a series page — separate from following the creator, since a reader might
 * want updates for one series without following everything else that creator posts. */
export async function subscribeToSeries(uid: string, workId: string): Promise<void> {
  await setDoc(seriesSubscriptionDoc(uid, workId), { workId, subscribedAt: new Date().toISOString() });
}

export async function unsubscribeFromSeries(uid: string, workId: string): Promise<void> {
  await deleteDoc(seriesSubscriptionDoc(uid, workId));
}

export async function isSubscribedToSeries(uid: string, workId: string): Promise<boolean> {
  const snap = await getDoc(seriesSubscriptionDoc(uid, workId));
  return snap.exists();
}

/** Every uid subscribed to `workId` — used both to notify on a new chapter and to show the
 * creator a subscriber count. Reads a collectionGroup rather than maintaining a denormalized
 * count, since this app doesn't use Firestore's aggregation queries anywhere else either. */
export async function getSeriesSubscriberCount(workId: string): Promise<number> {
  try {
    const snap = await getDocs(
      query(collectionGroup(db, "seriesSubscriptions"), where("workId", "==", workId))
    );
    return snap.size;
  } catch {
    return 0;
  }
}

/** Fire-and-forget notification to every subscriber of `workId` — called from addChapter()
 * alongside (and deduplicated against) the existing "notify followers of the creator" path, since
 * a subscriber who also follows the creator should only get one notification. */
export async function notifySeriesSubscribers(
  workId: string,
  seriesTitle: string,
  chapterLabel: string,
  coverImage: string | undefined,
  alreadyNotified: Set<string>
): Promise<void> {
  try {
    const snap = await getDocs(query(collectionGroup(db, "seriesSubscriptions"), where("workId", "==", workId)));
    const subscriberUids = snap.docs
      .map((d) => d.ref.parent.parent?.id)
      .filter((uid): uid is string => !!uid && !alreadyNotified.has(uid));
    await Promise.all(
      subscriberUids.map((uid) =>
        createNotification(
          uid,
          NotificationType.NEW_CHAPTER,
          "New chapter!",
          `${seriesTitle} — ${chapterLabel} is out now.`,
          `/manga/${workId}`,
          coverImage
        ).catch(() => {})
      )
    );
  } catch (error) {
    await logError(error, { operation: "notifications.notifySeriesSubscribers", workId });
  }
}

export interface NotificationsSnapshot {
  notifications: AppNotification[];
  unreadCount: number;
}

/**
 * Real-time listener on the latest 20 notifications. `unreadCount` is derived from that same
 * page rather than a separate full-collection query — for a notification bell that's the
 * number that matters in practice, and it avoids a second live listener per mounted bell.
 */
export function subscribeToNotifications(
  uid: string,
  callback: (snapshot: NotificationsSnapshot) => void
): Unsubscribe {
  const q = query(notificationsCollection(uid), orderBy("createdAt", "desc"), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const notifications = snap.docs.map(
        (d) => ({ id: d.id, ...d.data() }) as AppNotification
      );
      const unreadCount = notifications.filter((n) => !n.isRead).length;
      callback({ notifications, unreadCount });
    },
    () => {
      // Not signed in / rules rejected — degrade to an empty, quiet bell rather than throw.
      callback({ notifications: [], unreadCount: 0 });
    }
  );
}


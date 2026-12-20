import "server-only";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { NotificationType, type AnnouncementTarget } from "@/types";
import { inAudience } from "@/lib/announcements";
import { sendNativePush } from "@/lib/server/nativePush";

const WRITE_BATCH = 400;
const PUSH_CONCURRENCY = 20;

export interface AnnouncementDelivery {
  /** The announcements/{id} record this delivery belongs to; in-app ids are `ann_{id}`, so a retry never doubles them. */
  announcementId: string;
  title: string;
  body: string;
  target: AnnouncementTarget;
  url: string;
  deliverInApp: boolean;
  deliverPush: boolean;
  sentByName?: string;
  now?: number;
}

/**
 * Sends one announcement to its audience: an in-app notification each, and a web + native push to
 * everyone who hasn't turned announcement pushes off. Used by the Super Admin composer
 * (app/api/admin/announcements) and the daily broadcast (app/api/cron/daily-announcement).
 */
export async function deliverAnnouncement(db: Firestore, input: AnnouncementDelivery): Promise<{ recipientCount: number; pushSent: number }> {
  const now = input.now ?? Date.now();
  const createdAt = new Date(now).toISOString();
  const { announcementId, title, body: text, target, url } = input;

  // The audience. Narrow by an indexed field where there is one, then apply the exact rule.
  const users = db.collection("users");
  const base = target === "platinum" ? users.where("isPlatinum", "==", true)
    : target === "oba" ? users.where("obaUntil", ">", createdAt)
    : target === "creators" ? users.where("isCreator", "==", true)
    : target === "publishers" ? users.where("isPublisher", "==", true)
    : users;
  const snap = await base.get();
  const recipients = snap.docs.filter((d) => inAudience(d.data(), target, now));

  if (input.deliverInApp) {
    for (let i = 0; i < recipients.length; i += WRITE_BATCH) {
      const batch = db.batch();
      for (const d of recipients.slice(i, i + WRITE_BATCH)) {
        batch.set(d.ref.collection("notifications").doc(`ann_${announcementId}`), {
          type: NotificationType.ANNOUNCEMENT,
          title, body: text, actionURL: url,
          sentByName: input.sentByName ?? "ÍléOtaku",
          announcementId,
          isRead: false,
          createdAt,
        });
      }
      await batch.commit();
    }
  }

  let pushSent = 0;
  if (input.deliverPush) {
    const pushable = recipients.filter((d) => d.data().notificationPreferences?.announcements !== false);
    for (let i = 0; i < pushable.length; i += PUSH_CONCURRENCY) {
      const results = await Promise.all(pushable.slice(i, i + PUSH_CONCURRENCY).map(async (d) => {
        let sent = 0;
        const tokens = Array.isArray(d.data().fcmTokens) ? (d.data().fcmTokens as unknown[]).filter((t): t is string => typeof t === "string") : [];
        if (tokens.length) {
          try {
            const res = await getMessaging().sendEach(tokens.map((token) => ({
              token,
              notification: { title, body: text.slice(0, 500) },
              data: { url, type: "ANNOUNCEMENT" },
              webpush: { fcmOptions: { link: `https://ileotaku.com${url}` }, notification: { icon: "/icons/icon-192.png", badge: "/icons/icon-72.png" } },
            })));
            sent += res.successCount;
            const stale = res.responses
              .map((r, k) => (r.error && /registration-token-not-registered|invalid-registration-token/.test(r.error.code) ? tokens[k] : null))
              .filter((t): t is string => !!t);
            if (stale.length) await d.ref.update({ fcmTokens: FieldValue.arrayRemove(...stale) }).catch(() => {});
          } catch { /* push is best-effort */ }
        }
        try {
          const res = await sendNativePush({ targetUid: d.id, type: "ANNOUNCEMENT", title, message: text.slice(0, 500), url, dispatchId: `ann:${announcementId}:${d.id}` });
          const data = (await res.json().catch(() => ({}))) as { accepted?: number };
          sent += data.accepted ?? 0;
        } catch { /* best-effort */ }
        return sent > 0 ? 1 : 0;
      }));
      pushSent += results.reduce<number>((a, b) => a + b, 0);
    }
  }

  return { recipientCount: recipients.length, pushSent };
}

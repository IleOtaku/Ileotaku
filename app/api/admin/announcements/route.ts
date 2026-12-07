import { FieldValue } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { NotificationType } from "@/types";
import {
  ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TITLE_MAX, LIVE_DAYS_DEFAULT, LIVE_DAYS_MAX,
  inAudience, isAnnouncementTarget, safeAnnouncementLink,
} from "@/lib/announcements";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";
import { sendNativePush } from "@/lib/server/nativePush";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const DAY = 86_400_000;
const WRITE_BATCH = 400;
const PUSH_CONCURRENCY = 20;

/**
 * Super Admin announcements, done on the server (they used to fan out from the admin's browser,
 * one write per user, and their device push always failed because it never carried a title).
 *
 * POST { title, body, target, link?, deliverInApp, deliverPush, deliverHomeBanner,
 *        deliverCriticalModal, liveDays? }
 *   - in-app: one notification per recipient, id `ann_{announcementId}` (a retry never doubles it)
 *   - push: web (FCM tokens on the profile) and native devices, respecting the
 *     "announcements" notification preference
 *   - banner / critical modal: a public liveAnnouncements/{id} record the app shows to the
 *     audience until it expires or is ended
 * POST { action: "end", id } ends a live banner/modal early.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "super");
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const db = adminDb();

    if (body.action === "end") {
      const id = typeof body.id === "string" && /^[\w-]{1,80}$/.test(body.id) ? body.id : "";
      if (!id) throw new HttpError(400, "Invalid announcement.");
      const at = new Date().toISOString();
      await db.collection("liveAnnouncements").doc(id).delete();
      await db.collection("announcements").doc(id).set({ endedAt: at, endedBy: caller.uid }, { merge: true });
      return Response.json({ success: true, endedAt: at });
    }

    const title = typeof body.title === "string" ? body.title.trim() : "";
    const text = typeof body.body === "string" ? body.body.trim() : "";
    if (!title || title.length > ANNOUNCEMENT_TITLE_MAX) throw new HttpError(400, `A title of up to ${ANNOUNCEMENT_TITLE_MAX} characters is required.`);
    if (!text || text.length > ANNOUNCEMENT_BODY_MAX) throw new HttpError(400, `A message of up to ${ANNOUNCEMENT_BODY_MAX} characters is required.`);
    if (!isAnnouncementTarget(body.target)) throw new HttpError(400, "Pick an audience.");
    const target = body.target;
    if (body.link !== undefined && body.link !== null && body.link !== "" && !safeAnnouncementLink(body.link)) {
      throw new HttpError(400, "Links must be inside the app, like /pricing.");
    }
    const link = safeAnnouncementLink(body.link);
    const deliverInApp = body.deliverInApp === true;
    const deliverPush = body.deliverPush === true;
    const banner = body.deliverHomeBanner === true;
    const modal = body.deliverCriticalModal === true;
    if (!deliverInApp && !deliverPush && !banner && !modal) throw new HttpError(400, "Choose at least one way to deliver it.");
    const days = typeof body.liveDays === "number" && Number.isInteger(body.liveDays) ? Math.min(Math.max(body.liveDays, 1), LIVE_DAYS_MAX) : LIVE_DAYS_DEFAULT;

    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const expiresAt = banner || modal ? new Date(now + days * DAY).toISOString() : null;
    const ref = db.collection("announcements").doc();
    const url = link ?? "/";

    // The audience. Narrow by an indexed field where there is one, then apply the exact rule.
    const users = db.collection("users");
    const base = target === "platinum" ? users.where("isPlatinum", "==", true)
      : target === "oba" ? users.where("obaUntil", ">", createdAt)
      : target === "creators" ? users.where("isCreator", "==", true)
      : target === "publishers" ? users.where("isPublisher", "==", true)
      : users;
    const snap = await base.get();
    const recipients = snap.docs.filter((d) => inAudience(d.data(), target, now));

    if (deliverInApp) {
      for (let i = 0; i < recipients.length; i += WRITE_BATCH) {
        const batch = db.batch();
        for (const d of recipients.slice(i, i + WRITE_BATCH)) {
          batch.set(d.ref.collection("notifications").doc(`ann_${ref.id}`), {
            type: NotificationType.ANNOUNCEMENT,
            title, body: text, actionURL: url,
            sentByName: "ÍléOtaku",
            announcementId: ref.id,
            isRead: false,
            createdAt,
          });
        }
        await batch.commit();
      }
    }

    let pushSent = 0;
    if (deliverPush) {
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
            const res = await sendNativePush({ targetUid: d.id, type: "ANNOUNCEMENT", title, message: text.slice(0, 500), url, dispatchId: `ann:${ref.id}:${d.id}` });
            const data = (await res.json().catch(() => ({}))) as { accepted?: number };
            sent += data.accepted ?? 0;
          } catch { /* best-effort */ }
          return sent > 0 ? 1 : 0;
        }));
        pushSent += results.reduce<number>((a, b) => a + b, 0);
      }
    }

    const record = {
      title, body: text, target, link,
      deliverInApp, deliverPush, deliverHomeBanner: banner, deliverCriticalModal: modal,
      expiresAt, endedAt: null,
      sentBy: caller.uid,
      sentByName: typeof caller.profile.displayName === "string" ? caller.profile.displayName : "Admin",
      recipientCount: recipients.length,
      pushSent,
      createdAt,
    };
    await ref.set(record);
    if (expiresAt) {
      await db.collection("liveAnnouncements").doc(ref.id).set({ title, body: text, target, link, banner, modal, createdAt, expiresAt });
    }
    return Response.json({ success: true, id: ref.id, recipientCount: recipients.length, pushSent, expiresAt });
  });
}

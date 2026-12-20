import {
  ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TITLE_MAX, LIVE_DAYS_DEFAULT, LIVE_DAYS_MAX,
  isAnnouncementTarget, safeAnnouncementLink,
} from "@/lib/announcements";
import { deliverAnnouncement } from "@/lib/server/announcementDelivery";
import { adminDb, authenticate, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const DAY = 86_400_000;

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

    const { recipientCount, pushSent } = await deliverAnnouncement(db, {
      announcementId: ref.id, title, body: text, target, url, deliverInApp, deliverPush, now,
    });

    const record = {
      title, body: text, target, link,
      deliverInApp, deliverPush, deliverHomeBanner: banner, deliverCriticalModal: modal,
      expiresAt, endedAt: null,
      sentBy: caller.uid,
      sentByName: typeof caller.profile.displayName === "string" ? caller.profile.displayName : "Admin",
      recipientCount,
      pushSent,
      createdAt,
    };
    await ref.set(record);
    if (expiresAt) {
      await db.collection("liveAnnouncements").doc(ref.id).set({ title, body: text, target, link, banner, modal, createdAt, expiresAt });
    }
    return Response.json({ success: true, id: ref.id, recipientCount, pushSent, expiresAt });
  });
}

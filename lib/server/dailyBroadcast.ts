import "server-only";
import type { Firestore } from "firebase-admin/firestore";
import { DAILY_SEND_HOUR_UTC, dailyAnnouncementFor, watDate } from "@/lib/dailyAnnouncements";
import { deliverAnnouncement } from "@/lib/server/announcementDelivery";
import { HttpError } from "@/lib/server/firebaseAdmin";

/**
 * The daily engagement broadcast (lib/dailyAnnouncements.ts). Started at 12:00 WAT by the free
 * GitHub Actions workflow `.github/workflows/daily-announcement.yml`, with a second run 20 minutes
 * later as a backstop; whichever arrives first sends, the other finds the day already claimed.
 *
 * - It's on unless a Super Admin switches it off (platformSettings/dailyAnnouncements, server-only).
 * - Each WAT day sends at most once: announcements/daily-{date} is claimed in a transaction first.
 *   A claim left "sending" for 15 minutes (a crashed run) may be retried; in-app notifications use
 *   fixed ids, so a retry never doubles them.
 * - It never sends before 12:00 WAT, so a manual run in the morning does nothing.
 */
export const DAILY_SETTINGS = { collection: "platformSettings", doc: "dailyAnnouncements" } as const;
const STALE_CLAIM_MS = 15 * 60_000;

const settingsRef = (db: Firestore) => db.collection(DAILY_SETTINGS.collection).doc(DAILY_SETTINGS.doc);

export interface DailyBroadcastState {
  enabled: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
}

export async function getDailyBroadcast(db: Firestore): Promise<DailyBroadcastState> {
  const snap = await settingsRef(db).get();
  const d = (snap.exists ? snap.data() : undefined) ?? {};
  return {
    enabled: d.enabled !== false,
    updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : null,
    updatedByName: typeof d.updatedByName === "string" ? d.updatedByName : null,
  };
}

export async function setDailyBroadcast(
  db: Firestore,
  actor: { uid: string; displayName?: string; isSuperAdmin: boolean },
  enabled: unknown,
): Promise<DailyBroadcastState> {
  if (!actor.isSuperAdmin) throw new HttpError(403, "Only a Super Admin can switch the daily broadcast on or off.");
  if (typeof enabled !== "boolean") throw new HttpError(400, "Say whether the daily broadcast should be on or off.");
  await settingsRef(db).set({ enabled, updatedAt: new Date().toISOString(), updatedBy: actor.uid, updatedByName: actor.displayName ?? "Super Admin" });
  return getDailyBroadcast(db);
}

export type DailyRunResult =
  | { status: "sent"; date: string; index: number; recipientCount: number; pushSent: number }
  | { status: "skipped"; date: string; reason: "off" | "too-early" | "already-sent" | "in-progress" };

export async function runDailyBroadcast(db: Firestore, now = Date.now()): Promise<DailyRunResult> {
  const date = watDate(now);
  if ((await getDailyBroadcast(db)).enabled === false) return { status: "skipped", date, reason: "off" };
  if (new Date(now + 60 * 60_000).getUTCHours() < DAILY_SEND_HOUR_UTC + 1) return { status: "skipped", date, reason: "too-early" };

  const message = dailyAnnouncementFor(date);
  const ref = db.collection("announcements").doc(`daily-${date}`);
  const at = new Date(now).toISOString();
  const claim = await db.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (current.exists) {
      const d = current.data() ?? {};
      if (d.state === "sent") return "already-sent" as const;
      if (d.state === "sending" && now - Date.parse(String(d.claimedAt ?? "")) < STALE_CLAIM_MS) return "in-progress" as const;
    }
    tx.set(ref, {
      title: message.title, body: message.body, target: "everyone", link: message.link,
      deliverInApp: true, deliverPush: true, deliverHomeBanner: false, deliverCriticalModal: false,
      expiresAt: null, endedAt: null,
      sentBy: "daily-broadcast", sentByName: "Daily broadcast",
      daily: true, dailyIndex: message.index, state: "sending", claimedAt: at,
      recipientCount: 0, pushSent: 0, createdAt: at,
    });
    return "claimed" as const;
  });
  if (claim !== "claimed") return { status: "skipped", date, reason: claim };

  const { recipientCount, pushSent } = await deliverAnnouncement(db, {
    announcementId: ref.id, title: message.title, body: message.body, target: "everyone",
    url: message.link, deliverInApp: true, deliverPush: true, now,
  });
  await ref.set({ state: "sent", recipientCount, pushSent, sentAt: new Date().toISOString() }, { merge: true });
  return { status: "sent", date, index: message.index, recipientCount, pushSent };
}

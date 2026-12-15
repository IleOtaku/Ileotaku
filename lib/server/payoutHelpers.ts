/** Server-only helpers shared by the payout engine and the Paystack webhook. */
import type { Firestore } from "firebase-admin/firestore";
import { NotificationType, type LegacyCreatorPayoutLine, type LegacyPayoutRunStatus } from "@/types";
import { pushNotice } from "./noticePush";

export async function notifyUser(db: Firestore, uid: string, title: string, body: string, actionURL: string): Promise<void> {
  try {
    const notice = {
      // No dedicated payout type exists; EARNINGS_MILESTONE renders with the wallet icon and is
      // never suppressed by a notification preference.
      type: NotificationType.EARNINGS_MILESTONE,
      title,
      body,
      actionURL,
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    const ref = await db.collection("users").doc(uid).collection("notifications").add(notice);
    await pushNotice(uid, ref.id, notice);
  } catch {
    // A missed notification must never fail a payout.
  }
}

/** Status of a pre-ledger `payouts/{YYYY-MM}` run, for webhook events on transfers it sent. */
export function deriveLegacyRunStatus(lines: LegacyCreatorPayoutLine[]): { status: LegacyPayoutRunStatus; failedCount: number } {
  const relevant = lines.filter((l) => l.status !== "skipped");
  const failedCount = relevant.filter((l) => l.status === "failed").length;
  if (relevant.some((l) => l.status === "processing" || l.status === "pending")) return { status: "processing", failedCount };
  if (relevant.length > 0 && failedCount === relevant.length) return { status: "failed", failedCount };
  return { status: "completed", failedCount };
}

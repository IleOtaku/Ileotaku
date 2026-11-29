import { NextResponse } from "next/server";
import { authenticate, adminDb, handle, HttpError } from "@/lib/server/firebaseAdmin";

export const dynamic = "force-dynamic";

const todayKey = (date: Date) => date.toISOString().slice(0, 10);
const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/**
 * POST { action: "streak" } — records today's reading streak, backed by a server-written
 * chapter-delivery receipt (never client-editable history).
 *
 * Real-money economy: streaks are an engagement feature only. They no longer mint coins, and the
 * daily roulette is gone — every coin in the system is bought with naira.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request, "user");
    const body = (await request.json().catch(() => ({}))) as { action?: string };
    if (body.action !== "streak") throw new HttpError(410, "This reward has been retired.");

    const db = adminDb();
    const userRef = db.collection("users").doc(caller.uid);
    const now = new Date();
    const today = todayKey(now);
    const yesterday = todayKey(new Date(now.getTime() - 86_400_000));

    const receipts = userRef.collection("chapterReceipts");
    const [newToday, rereadToday] = await Promise.all([
      receipts.where("deliveredAt", ">=", today + "T00:00:00.000Z").limit(1).get(),
      receipts.where("lastDeliveredAt", ">=", today + "T00:00:00.000Z").limit(1).get(),
    ]);
    if (newToday.empty && rereadToday.empty) throw new HttpError(403, "Read a chapter today to keep your streak.");

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists) throw new HttpError(404, "Account not found.");
      const priorDays = isStringList(snap.data()!.streakDays) ? snap.data()!.streakDays as string[] : [];
      if (priorDays.includes(today)) return { streakCount: priorDays.length, alreadyClaimedToday: true };
      const streakDays = priorDays.includes(yesterday) ? [...priorDays, today] : [today];
      tx.update(userRef, { streakDays });
      return { streakCount: streakDays.length, alreadyClaimedToday: false };
    });
    return NextResponse.json(result);
  });
}

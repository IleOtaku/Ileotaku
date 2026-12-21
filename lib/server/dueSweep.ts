import "server-only";
import { after } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { releaseDue } from "@/lib/server/scheduledMessages";

const EVERY_MS = 60_000;
let lastSweep = 0;

/**
 * Scheduled DMs don't depend on the GitHub job alone: everyday traffic (opening the feed or the
 * app) delivers anything due across the app, at most once a minute per server instance and after
 * the response has gone out. With the repository private and its five-minute job paused,
 * messages still arrive as soon as anyone is using IleOtaku. Returns whether a sweep was queued.
 */
export function sweepScheduledSoon(db: Firestore, now = Date.now()) {
  if (now - lastSweep < EVERY_MS) return false;
  lastSweep = now;
  try {
    after(() => releaseDue(db, Date.now(), 25).then(
      () => undefined,
      (error) => console.error("[scheduled sweep]", String((error as { code?: string })?.code ?? "failed")),
    ));
    return true;
  } catch {
    return false; // outside a request (tests, scripts)
  }
}

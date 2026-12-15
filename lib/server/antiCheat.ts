import { FieldValue, type Firestore } from "firebase-admin/firestore";
import {
  HOLD_DAYS, HOLD_MESSAGE, MAX_EVENTS, RATE_LIMITS, SIGNALS, decide, onCheatHold, scoreOf,
  type CheatEvent, type RateBucket, type SignalKind,
} from "@/lib/antiCheat";
import { adminDb, HttpError } from "@/lib/server/firebaseAdmin";
import { NoticeOutbox } from "./noticePush";

/**
 * Server half of anti-cheat (lib/antiCheat.ts explains the policy).
 *
 * recordSignal() never throws: a detection must never break the request it's watching. It runs
 * its own small transaction on cheatScores/{uid} (+ users/{uid}, + a cheatCases doc on hold).
 */

const NOTIFY = "MODERATION_ACTION";

export interface SignalInput { route: string; detail?: string }

export async function recordSignal(uid: string, kind: SignalKind, input: SignalInput, db: Firestore = adminDb()): Promise<"none" | "warn" | "hold" | "evidence" | "staff_case" | "error"> {
  if (!uid) return "none";
  try {
    const scoreRef = db.collection("cheatScores").doc(uid);
    const userRef = db.collection("users").doc(uid);
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const spec = SIGNALS[kind];
    const event: CheatEvent = {
      at: now, kind, weight: spec.weight, route: input.route.slice(0, 80),
      ...(input.detail ? { detail: input.detail.slice(0, 200) } : {}),
    };

    const notices = new NoticeOutbox();
    const outcome = await db.runTransaction(async (tx) => {
      notices.reset();
      const [scoreSnap, userSnap] = await Promise.all([tx.get(scoreRef), tx.get(userRef)]);
      const user = userSnap.data() ?? {};
      if (!userSnap.exists || user.isBanned === true) return { decision: "none" as const };
      const prev = scoreSnap.data() ?? {};
      const events: CheatEvent[] = [...(Array.isArray(prev.events) ? prev.events : []), event].slice(-MAX_EVENTS);
      const score = scoreOf(events, nowMs);
      const staff = user.isAdmin === true || user.isFounder === true;
      const hold = onCheatHold(user);
      const staffCaseOpen = typeof prev.staffCaseId === "string" && prev.staffCaseId;
      let decision = decide({ score, critical: !!spec.critical, onHold: hold, staff, warnedAt: prev.warnedAt ?? null, now: nowMs });
      if (decision === "staff_case" && staffCaseOpen) decision = "evidence";

      const scorePatch: Record<string, unknown> = { uid, events, score, updatedAt: now };
      const notifications: { title: string; body: string }[] = [];
      let caseId: string | null = null;

      if (decision === "evidence") {
        const openCase = hold ? (user.antiCheatHold as { caseId: string }).caseId : (prev.staffCaseId as string);
        tx.set(db.collection("cheatCases").doc(openCase), {
          signals: FieldValue.arrayUnion(event), score, updatedAt: now,
        }, { merge: true });
      } else if (decision === "hold" || decision === "staff_case") {
        const caseRef = db.collection("cheatCases").doc();
        caseId = caseRef.id;
        tx.set(caseRef, {
          uid, status: "open", openedBy: "system", trigger: kind, score,
          displayName: typeof user.displayName === "string" ? user.displayName : "",
          handle: typeof user.handle === "string" ? user.handle : "",
          signals: events.slice(-20), held: decision === "hold", staff,
          openedAt: now, updatedAt: now,
        });
        if (decision === "hold") {
          const until = new Date(nowMs + HOLD_DAYS * 86_400_000).toISOString();
          // Keep any longer suspension an admin already set, and remember it so clearing the hold
          // as a mistake puts it back rather than wiping it.
          const prevSusp = typeof user.suspendedUntil === "string" && Date.parse(user.suspendedUntil) > nowMs ? user.suspendedUntil : null;
          tx.update(userRef, {
            antiCheatHold: { caseId, since: now, reason: spec.label, ...(prevSusp ? { prevSuspendedUntil: prevSusp } : {}) },
            suspendedUntil: prevSusp && Date.parse(prevSusp) > Date.parse(until) ? prevSusp : until,
          });
          notifications.push({ title: "Your account is on hold", body: HOLD_MESSAGE });
        } else {
          scorePatch.staffCaseId = caseId;
        }
      } else if (decision === "warn") {
        scorePatch.warnedAt = now;
        tx.update(userRef, { antiCheatWarnedAt: now });
        notifications.push({
          title: "A warning from ÍléOtaku",
          body: "We've noticed activity on your account that looks automated or tampered with. Please use the app normally: if it continues, your account will be suspended for review.",
        });
      }
      tx.set(scoreRef, scorePatch, { merge: true });
      for (const n of notifications) {
        notices.write(tx, userRef, {
          type: NOTIFY, title: n.title, body: n.body, actionURL: "/help", sentByName: "ÍléOtaku Safety",
          isRead: false, createdAt: now,
        });
      }
      return { decision, caseId, name: typeof user.displayName === "string" ? user.displayName : uid };
    });

    await notices.flush();
    if (outcome.caseId) await alertAdmins(db, outcome.caseId, outcome.name ?? uid, SIGNALS[kind].label).catch((e) => console.error("[anti-cheat alert]", e));
    return outcome.decision;
  } catch (error) {
    console.error("[anti-cheat] signal not recorded", { kind, route: input.route, error });
    return "error";
  }
}

/** Every admin gets an in-app notice that a case needs review. */
export async function alertAdmins(db: Firestore, caseId: string, name: string, reason: string) {
  const admins = await db.collection("users").where("isAdmin", "==", true).limit(50).get();
  const now = new Date().toISOString();
  const batch = db.batch(), notices = new NoticeOutbox();
  admins.docs.forEach((d) => notices.write(batch, d.ref, {
    type: NOTIFY, title: "Anti-cheat case needs review",
    body: `${name}: ${reason}. The account is on hold until someone reviews it.`,
    actionURL: "/admin?tab=anticheat", sentByName: "ÍléOtaku Safety", isRead: false, createdAt: now,
  }, `cheat_${caseId}`));
  await batch.commit();
  await notices.flush();
}

/** Refuse spending and creating while an account is on hold. */
export function assertNotOnHold(profile: Record<string, unknown> | null | undefined) {
  if (onCheatHold(profile)) throw new HttpError(423, HOLD_MESSAGE);
}

/* ------------------------------------------------------------------ rate */

/**
 * Per-instance sliding-window limiter. Serverless instances are reused while warm, and a bot
 * hammering an endpoint lands on the same instance again and again, which is exactly what this is
 * for: limits sit far above what a person can do by hand, so only automation trips them.
 */
const hits = new Map<string, number[]>();
const reported = new Map<string, number>();

export function rateExceeded(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const since = now - windowMs;
  const list = (hits.get(key) ?? []).filter((t) => t > since);
  list.push(now);
  hits.set(key, list.slice(-(limit + 5)));
  if (hits.size > 20_000) for (const k of [...hits.keys()].slice(0, 5_000)) hits.delete(k);
  return list.length > limit;
}

/** Throws 429 (and reports rate_abuse, at most once a minute per action) when over the limit. */
export async function guardRate(uid: string, bucket: RateBucket, route: string) {
  const [limit, seconds] = RATE_LIMITS[bucket];
  const key = `${uid}:${bucket}`;
  if (!rateExceeded(key, limit, seconds * 1000)) return;
  const last = reported.get(key) ?? 0;
  if (Date.now() - last > 60_000) {
    reported.set(key, Date.now());
    await recordSignal(uid, "rate_abuse", { route, detail: `${bucket}: over ${limit} in ${seconds}s` });
  }
  throw new HttpError(429, "Slow down a little and try again in a moment.");
}

/** For tests. */
export function resetRateState() {
  hits.clear();
  reported.clear();
}

/** recordSignal for routes that only hold a raw ID token. Best effort, never throws. */
export async function signalFromToken(idToken: string, kind: SignalKind, input: SignalInput): Promise<void> {
  if (!idToken) return;
  try {
    const db = adminDb();
    const { getAuth } = await import("firebase-admin/auth");
    const uid = (await getAuth().verifyIdToken(idToken)).uid;
    await recordSignal(uid, kind, input, db);
  } catch {
    /* an invalid token is just a bad request, not evidence */
  }
}

/**
 * Body keys the real app never sends to a route. Prices, balances, windows and ownership are
 * always the server's; a request carrying them came from a modified client.
 */
export const FORGED_KEYS = [
  "price", "priceCoins", "coins", "amount", "amountKobo", "balance", "paid", "until", "obaUntil",
  "platinumUntil", "platinumPassUntil", "prizeId", "isPlatinum", "isAdmin", "edition", "owned", "creatorShare", "discount",
] as const;

export function forgedKeysIn(body: unknown, allowed: readonly string[] = []): string[] {
  if (!body || typeof body !== "object") return [];
  return Object.keys(body).filter((k) => (FORGED_KEYS as readonly string[]).includes(k) && !allowed.includes(k));
}

/** Records a tampered_request when a body carries server-owned fields. Returns whether it did. */
export async function flagForgedBody(uid: string, body: unknown, route: string, allowed: readonly string[] = []): Promise<boolean> {
  const keys = forgedKeysIn(body, allowed);
  if (!keys.length) return false;
  await recordSignal(uid, "tampered_request", { route, detail: `sent ${keys.join(", ")}` });
  return true;
}

/** For routes that build their own Responses: a 429/423 Response to return, or null to carry on. */
export async function antiCheatGate(
  uid: string,
  bucket: RateBucket,
  route: string,
  opts: { profile?: Record<string, unknown> | null; hold?: boolean } = {},
): Promise<Response | null> {
  try {
    if (opts.hold && opts.profile) assertNotOnHold(opts.profile);
    await guardRate(uid, bucket, route);
    return null;
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ success: false, ok: false, message: error.message }, { status: error.status });
    throw error;
  }
}

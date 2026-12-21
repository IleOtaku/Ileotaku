import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

/**
 * Who uses the Android app and who uses the website. One small document per person (or signed-out
 * browser) says when they were last seen on each, and one per person per day says where they were
 * that day. Clients report at most once a day per platform, so writes stay near daily users.
 */
export const USAGE_PRESENCE = "usagePresence";
export const USAGE_DAYS = "usageDays";
export type UsageClient = "app" | "web";
const DAY_MS = 86_400_000;
/** Days are counted in Nigeria (WAT, UTC+1, no daylight saving). */
const WAT_OFFSET_MS = 3_600_000;

export function dayKey(now: number): string {
  return new Date(now + WAT_OFFSET_MS).toISOString().slice(0, 10);
}
export function startOfDay(now: number): number {
  const shifted = now + WAT_OFFSET_MS;
  return shifted - (shifted % DAY_MS) - WAT_OFFSET_MS;
}
export function recentDays(now: number, count: number): string[] {
  return Array.from({ length: count }, (_, i) => dayKey(now - (count - 1 - i) * DAY_MS));
}

/**
 * The Android app's requests carry React Native's default User-Agent: the app's name reduced to
 * plain ASCII letters plus its version, e.g. "lOtaku/0.14.1" (from "ÍléOtaku"), or the package
 * name. Browsers always start with "Mozilla/". Builds from 0.14.2 also send x-ileotaku-client.
 * Bare OkHttp ("okhttp/4.12.0") is kept for safety.
 */
const APP_AGENT = /^(?:[A-Za-z0-9._-]*otaku[A-Za-z0-9._-]*|okhttp)\/([0-9][\w.-]*)$/i;

export function detectClient(userAgent: string | null, header: string | null): UsageClient {
  if (header === "app" || header === "web") return header;
  return APP_AGENT.test((userAgent ?? "").trim()) ? "app" : "web";
}

/** The app version in the app's User-Agent ("lOtaku/0.14.1" -> "0.14.1"), when it is one. */
export function appVersionFromAgent(userAgent: string | null): string | null {
  const match = APP_AGENT.exec((userAgent ?? "").trim());
  return match && !/^okhttp$/i.test((userAgent ?? "").trim().split("/")[0]) ? cleanVersion(match[1]) : null;
}

export function cleanVersion(value: unknown): string | null {
  return typeof value === "string" && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value) ? value : null;
}

/** Signed-in people are counted by account; signed-out browsers by a random id, stored hashed. */
export function visitorKey(uid: string | null | undefined, visitorId: unknown): string | null {
  if (uid && /^[A-Za-z0-9_-]{1,128}$/.test(uid)) return `u_${uid}`;
  if (typeof visitorId === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(visitorId))
    return `v_${createHash("sha256").update(visitorId).digest("hex").slice(0, 32)}`;
  return null;
}

/** Repeat reports from one server instance in the same day are skipped before they cost a write. */
const recent = new Map<string, number>();
const markedDays = new Set<string>();
export function shouldRecord(key: string, client: UsageClient, now: number): boolean {
  const id = `${key}|${client}|${dayKey(now)}`;
  if (recent.has(id)) return false;
  if (recent.size > 5000) recent.clear();
  recent.set(id, now);
  return true;
}

export async function recordPresence(db: Firestore, input: { key: string; uid?: string | null; client: UsageClient; appVersion?: string | null; now?: number }) {
  const now = input.now ?? Date.now();
  if (!shouldRecord(input.key, input.client, now)) return false;
  const at = new Date(now).toISOString(), signedIn = input.key.startsWith("u_");
  const version = input.client === "app" ? cleanVersion(input.appVersion) : null;
  const batch = db.batch();
  batch.set(db.collection(USAGE_PRESENCE).doc(input.key), {
    signedIn,
    [input.client === "app" ? "lastAppAt" : "lastWebAt"]: at,
    ...(version ? { appVersion: version } : {}),
    updatedAt: at,
  }, { merge: true });
  const day = db.collection(USAGE_DAYS).doc(dayKey(now));
  // The day document itself (written once per server instance per day) marks when counting began.
  if (!markedDays.has(day.id)) { markedDays.add(day.id); batch.set(day, { day: day.id }, { merge: true }); }
  batch.set(day.collection("visitors").doc(input.key), { [input.client]: true, signedIn, updatedAt: at }, { merge: true });
  await batch.commit();
  return true;
}

type Window = { label: string; days: number };
export const WINDOWS: Window[] = [{ label: "today", days: 1 }, { label: "week", days: 7 }, { label: "month", days: 30 }];

export interface UsageReport {
  generatedAt: string;
  windows: Record<string, { app: number; web: number; both: number; total: number }>;
  daily: { day: string; app: number; web: number }[];
  appVersions: { version: string; people: number }[];
  everOnApp: number;
  everOnWeb: number;
  registeredUsers: number;
  appInstalls: { devices: number; people: number; activeThisMonth: number };
  trackingSince: string | null;
}

async function count(query: FirebaseFirestore.Query): Promise<number> {
  return (await query.count().get()).data().count;
}

/** Everything the admin Usage tab shows, from count queries plus the month's app users. */
export async function usageReport(db: Firestore, now = Date.now()): Promise<UsageReport> {
  const presence = db.collection(USAGE_PRESENCE);
  const since = (days: number) => new Date(startOfDay(now) - (days - 1) * DAY_MS).toISOString();
  const monthStart = since(30);
  const [appMonth, webCounts, everOnApp, everOnWeb, registeredUsers, devices, firstSeen] = await Promise.all([
    presence.where("lastAppAt", ">=", monthStart).get(),
    Promise.all(WINDOWS.map((w) => count(presence.where("lastWebAt", ">=", since(w.days))))),
    count(presence.where("lastAppAt", ">=", "")),
    count(presence.where("lastWebAt", ">=", "")),
    count(db.collection("users")),
    db.collection("nativePushDevices").where("enabled", "==", true).get(),
    db.collection(USAGE_DAYS).orderBy("day", "asc").limit(1).get(),
  ]);
  const appPeople = appMonth.docs.map((d) => d.data() as { lastAppAt?: string; lastWebAt?: string; appVersion?: string });
  const windows: UsageReport["windows"] = {};
  WINDOWS.forEach((w, i) => {
    const from = since(w.days);
    const onApp = appPeople.filter((p) => (p.lastAppAt ?? "") >= from);
    const both = onApp.filter((p) => (p.lastWebAt ?? "") >= from).length;
    windows[w.label] = { app: onApp.length, web: webCounts[i], both, total: onApp.length + webCounts[i] - both };
  });
  const daily = await Promise.all(recentDays(now, 14).map(async (day) => {
    const visitors = db.collection(USAGE_DAYS).doc(day).collection("visitors");
    const [app, web] = await Promise.all([count(visitors.where("app", "==", true)), count(visitors.where("web", "==", true))]);
    return { day, app, web };
  }));
  const versions = new Map<string, number>();
  for (const p of appPeople) versions.set(p.appVersion ?? "unknown", (versions.get(p.appVersion ?? "unknown") ?? 0) + 1);
  const deviceRows = devices.docs.map((d) => d.data() as { uid?: string; updatedAt?: string });
  return {
    generatedAt: new Date(now).toISOString(),
    windows,
    daily,
    appVersions: [...versions].map(([version, people]) => ({ version, people })).sort((a, b) => b.people - a.people),
    everOnApp,
    everOnWeb,
    registeredUsers,
    appInstalls: {
      devices: deviceRows.length,
      people: new Set(deviceRows.map((d) => d.uid).filter(Boolean)).size,
      activeThisMonth: deviceRows.filter((d) => (d.updatedAt ?? "") >= monthStart).length,
    },
    trackingSince: (firstSeen.docs[0]?.data().day as string | undefined) ?? null,
  };
}

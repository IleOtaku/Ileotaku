import { createHmac, timingSafeEqual } from "node:crypto";
import { adminDb } from "./firebaseAdmin";

const PROJECT_ID = "467bd371-0fc3-410b-a2e1-802740d7a4f7";
const PACKAGE = "com.ileotaku.mobile";
/**
 * The oldest Android build (versionCode) that still works with the server. Apps older than this
 * show a full-screen "please update" instead of a dismissible banner. Raise it only when a server
 * change would break older builds; anything newer than the live release would lock everyone out.
 */
export const ANDROID_MIN_VERSION_CODE = 1;

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export interface AndroidRelease {
  buildId: string;
  version: string;
  versionCode: number;
  downloadUrl: string;
  createdAt: string;
  completedAt: string;
  expiresAt: string | null;
}

export function validExpoSignature(body: string, signature: string | null, secret: string): boolean {
  if (secret.length < 16 || !signature || !/^sha1=[a-f0-9]{40}$/.test(signature)) return false;
  const expected = `sha1=${createHmac("sha1", secret).update(body).digest("hex")}`;
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

/** Restrict redirects to Expo's APK artifact endpoints, never arbitrary webhook URLs. */
export function apkUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return null;
    if (url.hostname === "expo.dev" && /^\/artifacts\/eas\/[\w-]+\.apk$/.test(url.pathname)) return url.href;
    if (url.hostname === "artifacts.eascdn.net" && /^\/[\w/-]+\.apk$/.test(url.pathname)) return url.href;
  } catch { /* invalid URL */ }
  return null;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function date(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT/.test(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

/** Only signed, installable builds from our direct distribution profiles may go live. */
export function releaseFromWebhook(value: unknown): AndroidRelease | null {
  const event = record(value), metadata = record(event.metadata);
  if (event.status !== "finished" || event.platform !== "android" || event.appId !== PROJECT_ID) return null;
  if (!["preview", "release"].includes(String(metadata.buildProfile)) || metadata.distribution !== "internal" || metadata.appIdentifier !== PACKAGE) return null;
  if (metadata.developmentClient === true || record(metadata.trackingContext).dev_client === true) return null;
  const downloadUrl = apkUrl(record(event.artifacts).buildUrl);
  const versionCode = typeof metadata.appBuildVersion === "string" && /^[1-9]\d*$/.test(metadata.appBuildVersion) ? Number(metadata.appBuildVersion) : NaN;
  const createdAt = date(event.createdAt), completedAt = date(event.completedAt);
  const expiresAt = event.expirationDate == null ? null : date(event.expirationDate);
  if (!downloadUrl || typeof event.id !== "string" || !UUID.test(event.id) || !Number.isSafeInteger(versionCode)) return null;
  if (typeof metadata.appVersion !== "string" || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(metadata.appVersion)) return null;
  if (!createdAt || !completedAt || Date.parse(completedAt) < Date.parse(createdAt) || Date.parse(completedAt) > Date.now() + 300_000) return null;
  if (event.expirationDate != null && (!expiresAt || Date.parse(expiresAt) <= Date.now())) return null;
  return { buildId: event.id, version: metadata.appVersion, versionCode, downloadUrl, createdAt, completedAt, expiresAt };
}

/** Version codes increase on EAS, so late/retried webhooks cannot roll back the download. */
export async function publishAndroidRelease(release: AndroidRelease): Promise<boolean> {
  const db = adminDb(), ref = db.collection("appReleases").doc("android");
  return db.runTransaction(async transaction => {
    const previous = (await transaction.get(ref)).data();
    if (previous && (previous.buildId === release.buildId || Number(previous.versionCode) >= release.versionCode)) return false;
    transaction.set(ref, release);
    return true;
  });
}

export async function getAndroidRelease(): Promise<AndroidRelease | null> {
  const value = (await adminDb().collection("appReleases").doc("android").get()).data();
  if (!value) return null;
  // Re-validate persisted data before using it for a public redirect.
  return releaseFromWebhook({
    id: value.buildId, appId: PROJECT_ID, status: "finished", platform: "android",
    metadata: { buildProfile: "release", distribution: "internal", appIdentifier: PACKAGE, appVersion: value.version, appBuildVersion: String(value.versionCode) },
    artifacts: { buildUrl: value.downloadUrl }, createdAt: value.createdAt, completedAt: value.completedAt, expirationDate: value.expiresAt,
  });
}

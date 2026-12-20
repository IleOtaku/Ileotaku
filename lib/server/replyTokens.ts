import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./firebaseAdmin";

/**
 * A notification's Reply button works while the app is closed, when starting Firebase on the
 * phone is too slow for Android to wait. Each DM push carries a pass that lets that one person
 * reply to (or mark read) that one conversation for a few days, and nothing else.
 */
export const REPLY_TOKEN_TTL_MS = 3 * 24 * 3600_000;
export type ReplyPass = { u: string; c: string; e: number };

function secret(): string {
  const explicit = process.env.REPLY_TOKEN_SECRET;
  if (explicit && explicit.length >= 32) return explicit;
  const account = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (account) {
    // Derived from the service account's private key, which only the server holds.
    let key = account;
    try { key = (JSON.parse(account) as { private_key?: string }).private_key ?? account; } catch { /* raw value */ }
    return createHash("sha256").update("ileotaku-dm-reply-v1:" + key).digest("hex");
  }
  if (process.env.NEXT_PUBLIC_FIREBASE_EMULATORS === "true" || process.env.REPLY_TOKEN_TEST === "1") return "local-emulator-reply-secret-not-for-production";
  throw new HttpError(503, "Quick reply isn't configured.");
}

export function signReplyToken(uid: string, conversationId: string, now = Date.now(), key = secret()): string {
  const body = Buffer.from(JSON.stringify({ u: uid, c: conversationId, e: now + REPLY_TOKEN_TTL_MS } satisfies ReplyPass)).toString("base64url");
  return body + "." + createHmac("sha256", key).update(body).digest("base64url");
}

export function verifyReplyToken(token: unknown, now = Date.now(), key = secret()): ReplyPass | null {
  if (typeof token !== "string" || token.length > 900) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const expected = createHmac("sha256", key).update(body).digest(), given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const pass = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ReplyPass;
    if (typeof pass.u !== "string" || typeof pass.c !== "string" || typeof pass.e !== "number" || pass.e < now) return null;
    return pass;
  } catch { return null; }
}

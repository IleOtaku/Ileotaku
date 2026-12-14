/** One-time referral attribution and personal invite code. Referrals are recorded by a
 * server-side Firebase Admin transaction and never mint coins (real-money economy).
 */
import { auth } from "./firebase";
import { logError } from "./errorLogger";

export const REFERRAL_STORAGE_KEY = "ileotaku_referral_code";
const validCode = (value: string): boolean => /^[A-Za-z0-9_-]{3,40}$/.test(value);

export const referralLink = (code: string): string =>
  `https://ileotaku.com/join?ref=${encodeURIComponent(code)}`;

export async function ensureReferralCode(uid: string): Promise<string> {
  const user = auth.currentUser;
  if (!user || user.uid !== uid) throw new Error("Please sign in to get your referral code.");
  const token = await user.getIdToken();
  const response = await fetch("/api/referrals/code", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const result = await response.json() as { code?: string; message?: string };
  if (!response.ok || !result.code) throw new Error(result.message ?? "Couldn't load referral code.");
  return result.code;
}

export async function applyReferral(newUid: string, code: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || user.uid !== newUid || !validCode(code.trim())) return false;
  const token = await user.getIdToken();
  const response = await fetch("/api/apply-referral", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ referralCode: code.trim() }),
  });
  const outcome = await response.json() as { success?: boolean; message?: string };
  if (!response.ok || !outcome.success) {
    const reason = new Error(outcome.message ?? "Referral couldn't be redeemed.");
    // A refused code (expired 7-day window, own code, already used) is the rules working, not a bug.
    if (response.status >= 500 || response.ok) await logError(reason, { operation: "referrals.applyReferral", uid: newUid });
    throw reason;
  }
  return true;
}

/** The URL remains the fallback when storage is disabled. Never discard a code
 * on payment/network failure, allowing the account to retry within 7 days.
 */
export async function redeemPendingReferral(uid: string): Promise<boolean> {
  let fromUrl = "";
  if (typeof window !== "undefined") {
    fromUrl = new URLSearchParams(window.location.search).get("ref") ?? "";
  }
  const fromStorage = (() => {
    try { return localStorage.getItem(REFERRAL_STORAGE_KEY) ?? ""; }
    catch { return ""; }
  })();
  const code = (fromUrl || fromStorage).trim();
  if (!validCode(code)) return false;
  const applied = await applyReferral(uid, code);
  if (applied) {
    try { localStorage.removeItem(REFERRAL_STORAGE_KEY); } catch { /* disabled */ }
  }
  return applied;
}

/**
 * Missing Features sprint — Part 15: referrals. A code lives directly on the profile
 * (`users/{uid}.referralCode`) rather than a separate lookup collection — the one place that needs
 * to resolve "who owns this code" (applyReferral, right after a brand-new signup) just queries
 * `users` by that field, which this app's rules already leave readable.
 */
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { auth, db } from "./firebase";
import { logError } from "./errorLogger";
import { getUserProfile, updateUserPrefs } from "./firestore";

/** Where /join?ref=CODE parks the code until a brand-new account exists to credit it to. Lives
 * here rather than in the React component that writes it, so non-component callers (lib/auth.ts's
 * social-signup path) can read it without importing a client component. */
export const REFERRAL_STORAGE_KEY = "ileotaku_referral_code";

function randomCode(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

/** Idempotent — a no-op once the account already has a code. Prefers the account's own @handle
 * (easier to remember/share than a random string) once one exists, falling back to a random code
 * for an account that hasn't picked a handle yet. */
export async function ensureReferralCode(uid: string): Promise<string> {
  const profile = await getUserProfile(uid);
  if (profile?.referralCode) return profile.referralCode;
  const code = (profile?.handle || randomCode()).toUpperCase();
  await updateUserPrefs(uid, { referralCode: code });
  return code;
}

export async function findUidByReferralCode(code: string): Promise<string | null> {
  try {
    const snap = await getDocs(query(collection(db, "users"), where("referralCode", "==", code.toUpperCase()), limit(1)));
    return snap.empty ? null : snap.docs[0].id;
  } catch (error) {
    await logError(error, { operation: "referrals.findUidByReferralCode", code });
    return null;
  }
}

/**
 * Called once, right after a brand-new account finishes signing up, when app/join's captured code
 * is still sitting in localStorage (see SignupForm). Crediting coins onto the REFERRER's account
 * can't be a direct client Firestore write from the new signup's own session — that's someone
 * else's document, and a client-writable "credit someone else's coins" rule would let any
 * signed-in user set anyone's balance to whatever they want (the exact anti-pattern
 * lib/payments.ts's tipCreator() was already rewritten away from — see its own doc comment).
 * This instead calls app/api/apply-referral, a trusted server-side route that verifies the new
 * user's identity and credits both sides in one admin-privileged transaction.
 */
export async function applyReferral(newUid: string, code: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || user.uid !== newUid) return;
  try {
    const idToken = await user.getIdToken();
    await fetch("/api/apply-referral", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken, referralCode: code }),
    });
  } catch (error) {
    await logError(error, { operation: "referrals.applyReferral", newUid, code });
  }
}

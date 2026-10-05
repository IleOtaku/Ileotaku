import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

export const dynamic = "force-dynamic";

/**
 * Missing Features sprint, Part 15 — referrals. Mirrors app/api/tip-creator/route.ts's own
 * reasoning exactly: crediting coins onto the REFERRER's account can't be a direct client
 * Firestore write from the new signup's own session (that's someone else's document), and a
 * client-writable "credit someone else's coins" rule would let any signed-in user set anyone's
 * balance to whatever they want. This route verifies the caller's identity server-side via their
 * ID token, then does both sides of the credit in one admin-privileged transaction.
 *
 * Requires FIREBASE_SERVICE_ACCOUNT (same as the notifications-send and tip-creator routes).
 */
export async function POST(request: Request) {
  const { idToken, referralCode } = await request.json();

  if (!idToken || typeof referralCode !== "string" || !referralCode.trim()) {
    return Response.json({ success: false, message: "Invalid referral request." }, { status: 400 });
  }

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!serviceAccountJson) {
    return Response.json({ success: false, message: "FIREBASE_SERVICE_ACCOUNT is not configured." }, { status: 500 });
  }
  if (!getApps().length) {
    initializeApp({ credential: cert(JSON.parse(serviceAccountJson)) });
  }

  let newUid: string;
  try {
    newUid = (await getAuth().verifyIdToken(idToken)).uid;
  } catch {
    return Response.json({ success: false, message: "Your session has expired — please sign in again." }, { status: 401 });
  }

  const db = getFirestore();
  const REFERRER_BONUS = 30;
  const NEW_USER_BONUS = 10;

  try {
    const codeSnap = await db.collection("users").where("referralCode", "==", referralCode.trim().toUpperCase()).limit(1).get();
    if (codeSnap.empty) {
      return Response.json({ success: false, message: "That referral code doesn't exist." }, { status: 404 });
    }
    const referrerUid = codeSnap.docs[0].id;
    if (referrerUid === newUid) {
      return Response.json({ success: false, message: "You can't refer yourself." }, { status: 400 });
    }

    const referrerRef = db.collection("users").doc(referrerUid);
    const newUserRef = db.collection("users").doc(newUid);

    await db.runTransaction(async (tx) => {
      const [referrerSnap, newUserSnap] = await Promise.all([tx.get(referrerRef), tx.get(newUserRef)]);
      if (!referrerSnap.exists || !newUserSnap.exists) throw new Error("ACCOUNT_NOT_FOUND");

      const referrer = referrerSnap.data()!;
      const newUser = newUserSnap.data()!;
      const referrerBalance = (referrer.coins ?? 0) + REFERRER_BONUS;
      const newUserBalance = (newUser.coins ?? 0) + NEW_USER_BONUS;
      const now = new Date().toISOString();

      tx.update(referrerRef, {
        coins: referrerBalance,
        "referralStats.referred": [...(referrer.referralStats?.referred ?? []), newUid],
        "referralStats.totalCoins": (referrer.referralStats?.totalCoins ?? 0) + REFERRER_BONUS,
      });
      tx.set(referrerRef.collection("transactions").doc(), {
        userId: referrerUid,
        type: "reward",
        amount: REFERRER_BONUS,
        balanceAfter: referrerBalance,
        description: "Referral bonus — a friend joined using your link",
        category: "streak",
        createdAt: now,
      });

      tx.update(newUserRef, { coins: newUserBalance });
      tx.set(newUserRef.collection("transactions").doc(), {
        userId: newUid,
        type: "reward",
        amount: NEW_USER_BONUS,
        balanceAfter: newUserBalance,
        description: "Welcome bonus — signed up via a referral link",
        category: "streak",
        createdAt: now,
      });
    });

    return Response.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN";
    const friendly = message === "ACCOUNT_NOT_FOUND" ? "Couldn't find that account." : "Couldn't apply the referral. Please try again.";
    return Response.json({ success: false, message: friendly }, { status: 400 });
  }
}

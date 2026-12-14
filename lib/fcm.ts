import { getToken, getMessaging, isSupported, onMessage } from "firebase/messaging";
import { arrayUnion, doc, updateDoc } from "firebase/firestore";
import app, { db } from "./firebase";
import { logError } from "./errorLogger";

export type NotificationPermissionStatus = "granted" | "denied" | "default" | "unsupported";

/** Reads the current browser notification permission without prompting — used to render
 * Enabled/Disabled/Not asked in Settings. */
export function getNotificationPermissionStatus(): NotificationPermissionStatus {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

/** Resolves once `registration` has an active worker (or after 10s, to let getToken report the real error). */
export async function activeRegistration(registration: ServiceWorkerRegistration, timeoutMs = 10_000): Promise<ServiceWorkerRegistration> {
  if (registration.active) return registration;
  const worker = registration.installing ?? registration.waiting;
  if (!worker) return registration;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    const check = () => {
      if (worker.state === "activated" || worker.state === "redundant") {
        clearTimeout(timer);
        worker.removeEventListener("statechange", check);
        resolve();
      }
    };
    worker.addEventListener("statechange", check);
    check();
  });
  return registration;
}

/**
 * Asks the browser for notification permission, then (if granted) registers for an FCM token
 * and saves it to the user's `fcmTokens` array in Firestore — app/api/notifications/send
 * delivers pushes to every token in that array when lib/notifications.ts creates a notification. Requires NEXT_PUBLIC_FIREBASE_VAPID_KEY (from the Firebase Console's
 * Cloud Messaging settings) to be set.
 */
export async function requestNotificationPermission(uid: string): Promise<NotificationPermissionStatus> {
  if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator)) return "unsupported";

  const supported = await isSupported().catch(() => false);
  if (!supported) return "unsupported";

  const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
  if (!vapidKey) throw new Error("Web push needs NEXT_PUBLIC_FIREBASE_VAPID_KEY in the deployment environment.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;

  try {
    // A first-time register() resolves while the worker is still installing; subscribing then
    // fails with "Subscription failed - no active Service Worker". Wait until it's active.
    const registration = await activeRegistration(await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: registration,
    });
    if (!token) throw new Error("Firebase returned no push registration token.");
    await updateDoc(doc(db, "users", uid), { fcmTokens: arrayUnion(token) });
  } catch (error) {
    await logError(error, { operation: "fcm.requestNotificationPermission", uid });
    throw error;
  }

  return "granted";
}

/** Foreground message listener — fires while the app tab is open and focused (background
 * messages instead reach public/sw.js's own `push` event handler). Returns an unsubscribe
 * function, or null if messaging isn't supported in this browser. */
export async function listenForForegroundMessages(
  callback: (title: string, body: string) => void
): Promise<(() => void) | null> {
  const supported = await isSupported().catch(() => false);
  if (!supported) return null;
  const messaging = getMessaging(app);
  return onMessage(messaging, (payload) => {
    callback(payload.notification?.title ?? "ÍléOtaku", payload.notification?.body ?? "");
  });
}

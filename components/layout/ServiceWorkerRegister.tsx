"use client";

import { useEffect } from "react";

const PUSH_CLEANUP_KEY = "ileotaku-stale-push-cleanup-v1";

/** Beta feedback bug: "Notifications push nothing but ads, even when i have activities going
 * on" / "Ads should stop sending notifications." Removing Monetag's importScripts from sw.js
 * (see that file's own history) stops any NEW ad push subscription from being created, but a
 * browser that had already granted permission to the OLD ad-serving worker keeps a real
 * PushSubscription object that's independent of whatever code is on the page now — Monetag (or
 * whichever vendor) owns that subscription's endpoint and can keep sending to it forever unless
 * it's explicitly unsubscribed. This purges any such leftover subscription once per browser (the
 * localStorage flag stops it from ever re-running and fighting a real, legitimate FCM
 * subscription this same user opts into later via Settings). */
async function cleanupStalePushSubscription(registration: ServiceWorkerRegistration): Promise<void> {
  try {
    if (localStorage.getItem(PUSH_CLEANUP_KEY)) return;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) await subscription.unsubscribe();
    localStorage.setItem(PUSH_CLEANUP_KEY, "true");
  } catch {
    // Best-effort — worst case a stray ad subscription lingers a little longer, not a crash.
  }
}

/** Update an existing browser notification worker without installing a PWA worker on
 * new visits. The worker has no fetch handler, page shell, or offline cache. FCM registers
 * it on demand when a reader opts into browser notifications. */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    // Remove only our old HTTP caches; readers' explicitly saved chapters in IndexedDB stay.
    if ("caches" in window) {
      caches.keys().then(names => Promise.all(names.filter(name => /^ileotaku-(shell|static|dynamic|covers|chapters)-/.test(name)).map(name => caches.delete(name)))).catch(() => {});
    }
    navigator.serviceWorker.getRegistrations().then(registrations => {
      for (const registration of registrations) {
        const worker = registration.active ?? registration.waiting ?? registration.installing;
        if (!worker || new URL(worker.scriptURL).origin !== window.location.origin || new URL(worker.scriptURL).pathname !== "/sw.js") continue;
        registration.update().catch(() => {});
        cleanupStalePushSubscription(registration).catch(() => {});
      }
    }).catch(() => {});
  }, []);
  return null;
}
